import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { TokenUsage } from "./gemini";
import { isMissingColumn, isMissingRelation } from "./db";
import { tutorConfig } from "./tutor/config";
import type { TutorUsageBucket, UsageBucket, UsageSummary } from "./tutor/api-contract";

export type { TutorUsageBucket, UsageBucket, UsageSummary } from "./tutor/api-contract";

/**
 * Per-student AI limits (migration 0004). Every AI route wraps its model call in `withAiBudget`:
 * it reserves a call (an atomic SQL function that refuses once the student is at their limit), runs
 * the call, then records how it ended. Failed calls don't count, so a provider outage doesn't use up
 * anyone's limit. Limits are rolling windows (the last 24 hours / the last 60 minutes), not calendar days.
 *
 * The tutor has its own bucket, "tutor" (migration 0013): per hour and per 24 hours, from config
 * (tutorConfig().tutorLimits) with per-user overrides in ai_quotas. If 0013 isn't applied yet, tutor calls
 * are counted in the light bucket instead.
 */

export type AiWeight = "heavy" | "light" | "tutor";
/** The weights that have a quota row (ai_quotas heavy_* / light_*). */
type QuotaWeight = Exclude<AiWeight, "tutor">;

/**
 * What each AI action costs. The ONE table of weights: change a weight here and nowhere else.
 * - reanalyze: not decided by the product owner yet; heavy because it costs the same as the first run.
 * - cover_letter: not decided by the product owner yet; light by default.
 */
export const AI_WEIGHTS = {
  analyze: "heavy", // first analysis of a job
  reanalyze: "heavy", // any later analysis of the same job
  master_review: "heavy", // the one-time review of the master resume (no job); re-running it costs the same
  parse_resume: "heavy", // resume import (PDF or pasted text)
  builder_draft: "heavy", // "Build my resume" in the guided builder
  intake_meta: "light", // company/title/location from a pasted posting
  cover_letter: "light",
  coach_examples: "light",
  coach_questions: "light",
  extract_facts: "light",
  tutor_message: "tutor", // one turn of the Resume Tutor chat
  tutor_react: "tutor", // the silent re-check of an edited entry (spec v2 §1.1)
  tutor_onboard: "heavy", // the Resume Tutor's first-run review (silent) and opener
} as const satisfies Record<string, AiWeight>;

export type AiAction = keyof typeof AI_WEIGHTS;

export type AiLimit = {
  /** Calls allowed in the window. 0 = this user's AI is turned off. */
  limit: number;
  windowMs: number;
  /** The same window as a Postgres interval, for reserve_ai_call. */
  interval: string;
};

const HOUR = 60 * 60 * 1000;

const positiveInt = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * Limits from env: AI_HEAVY_PER_DAY (default 10, rolling 24h) and AI_LIGHT_PER_HOUR (default 120, rolling 60 min).
 * After migration 0008 the limits live in `ai_quotas` per user; these are the fallback before 0008 and are
 * still passed to reserve_ai_call as p_limit / p_window.
 */
export function aiLimits(env: Record<string, string | undefined> = process.env): Record<QuotaWeight, AiLimit> {
  return {
    heavy: { limit: positiveInt(env.AI_HEAVY_PER_DAY, 10), windowMs: 24 * HOUR, interval: "24 hours" },
    light: { limit: positiveInt(env.AI_LIGHT_PER_HOUR, 120), windowMs: HOUR, interval: "60 minutes" },
  };
}

export type QuotaBucket = { limit: number; remaining: number; resetAt: string | null };
export type Quota = Record<QuotaWeight, QuotaBucket>;

/**
 * The signed-in user's row in `ai_quotas` (migration 0008): their limit, calls left and window reset per weight.
 * RLS returns only their own row. A window that has passed reads as full (the next call refills it).
 * Returns null, without throwing, when the table or columns are missing (before 0008), there's no row, or the
 * read fails; the caller then uses the env limits.
 */
export async function readQuota(supabase: SupabaseClient, now = new Date()): Promise<Quota | null> {
  try {
    const { data, error } = await supabase
      .from("ai_quotas")
      .select("heavy_limit, heavy_remaining, heavy_resets_at, light_limit, light_remaining, light_resets_at")
      .maybeSingle();
    if (error) {
      if (!isMissingRelation(error) && !isMissingColumn(error)) console.warn("ai_quotas read failed:", error.message);
      return null;
    }
    const row = data as {
      heavy_limit: number; heavy_remaining: number; heavy_resets_at: string | null;
      light_limit: number; light_remaining: number; light_resets_at: string | null;
    } | null;
    if (!row) return null;
    const counts = [row.heavy_limit, row.heavy_remaining, row.light_limit, row.light_remaining];
    if (!counts.every((n) => typeof n === "number" && Number.isFinite(n))) return null; // not a quota row
    const bucket = (limit: number, remaining: number, resetAt: string | null): QuotaBucket =>
      resetAt && Date.parse(resetAt) <= now.getTime()
        ? { limit, remaining: limit, resetAt: null }
        : { limit, remaining, resetAt };
    return {
      heavy: bucket(row.heavy_limit, row.heavy_remaining, row.heavy_resets_at),
      light: bucket(row.light_limit, row.light_remaining, row.light_resets_at),
    };
  } catch (e) {
    console.warn("ai_quotas read failed:", e);
    return null;
  }
}

/** Thrown by withAiBudget when the student is at their limit (429) or usage can't be checked (503). */
export class AiBudgetError extends Error {
  constructor(
    message: string,
    readonly status: 429 | 503,
    readonly weight: AiWeight,
    readonly resetAt: string | null = null,
  ) {
    super(message);
    this.name = "AiBudgetError";
  }
}

export const USAGE_CHECK_MESSAGE = "Couldn't check your AI usage. Check your connection and try again.";

/** "about 3 hours", "about 25 minutes", "a minute or so". */
export function roughlyIn(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60000));
  if (min < 2) return "in a minute or so";
  if (min < 60) return `in about ${min} minutes`;
  const h = Math.round(min / 60);
  return h <= 1 ? "in about an hour" : `in about ${h} hours`;
}

/**
 * The 429 message: which limit, and when it frees up. Worded differently from the AI provider's own
 * quota message (AI_LIMIT_MESSAGE), so a student can tell "my limit" from "the AI is down".
 */
/** The 429 message for the tutor's hour or day bucket (the one that is full). */
export function tutorLimitMessage(window: "hour" | "day", limit: number, resetAt: string | null, now = new Date()): string {
  if (limit === 0) return "Tutor messages are turned off for your account.";
  const when = resetAt ? roughlyIn(Date.parse(resetAt) - now.getTime()) : "later";
  return window === "hour"
    ? `You've reached your limit of ${limit} tutor messages per hour. More open up ${when}.`
    : `You've used all ${limit} of your tutor messages for the last 24 hours. The next one opens up ${when}.`;
}

export function limitMessage(weight: QuotaWeight, lim: AiLimit, resetAt: string | null, now = new Date()): string {
  if (lim.limit === 0) {
    return weight === "heavy"
      ? "AI analyses are turned off for your account."
      : "Quick AI actions are turned off for your account.";
  }
  const when = resetAt ? roughlyIn(Date.parse(resetAt) - now.getTime()) : "later";
  return weight === "heavy"
    ? `You've used all ${lim.limit} of your analyses for the last 24 hours (job analyses, resume imports and resume drafts count). The next one opens up ${when}.`
    : `You've reached your limit of ${lim.limit} quick AI actions per hour (coaching, cover letters and job details). More open up ${when}.`;
}

/**
 * When the next call of this weight frees up: rows are the student's counted calls in the window
 * (oldest first). Once `rows - limit + 1` of them age out there's room again.
 */
export function resetTime(createdAts: string[], lim: AiLimit): string | null {
  const sorted = [...createdAts].sort();
  const at = sorted.length - lim.limit;
  if (at < 0 || !sorted[at]) return null;
  return new Date(Date.parse(sorted[at]) + lim.windowMs).toISOString();
}

async function countedSince(supabase: SupabaseClient, since: Date, weight?: AiWeight) {
  let q = supabase.from("ai_usage").select("weight, created_at").in("status", ["pending", "ok"]).gt("created_at", since.toISOString());
  if (weight) q = q.eq("weight", weight);
  const { data, error } = await q.order("created_at", { ascending: true });
  return { rows: (data ?? []) as { weight: AiWeight; created_at: string }[], error };
}

/** Collects token counts from every model call made inside one budgeted call. */
export type Meter = { add: (u: TokenUsage) => void; readonly usage: Required<TokenUsage> };

const newMeter = (): Meter => {
  const usage: Required<TokenUsage> = { promptTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0, model: "" };
  return {
    usage,
    add: (u) => {
      usage.promptTokens += u.promptTokens;
      usage.outputTokens += u.outputTokens;
      usage.totalTokens += u.totalTokens;
      usage.cachedTokens += u.cachedTokens;
      if (u.model) usage.model = u.model;
    },
  };
};

let warnedMissing = false;
let warnedNoCached = false;
let warnedTutorFallback = false;

type FinishArgs = {
  p_id: string;
  p_status: "ok" | "failed";
  p_prompt: number;
  p_output: number;
  p_total: number;
  p_model: string;
};

/**
 * Record how a call ended, with its cached prompt tokens (p_cached, migration 0010). Until 0010 is run the
 * database still has the 0008 signature, which PostgREST reports as a missing function; then retry once
 * without p_cached so the usage (and the quota refund on failure) is still recorded, and say once that
 * cached tokens aren't stored. Never throws: a failed record is only logged.
 */
async function recordFinish(supabase: SupabaseClient, args: FinishArgs, cached: number): Promise<void> {
  const missingFunction = (e: { code?: string; message?: string } | null | undefined) =>
    !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|function .* does not exist/i.test(e.message ?? ""));
  try {
    let { error } = await supabase.rpc("finish_ai_call", { ...args, p_cached: cached });
    if (error && missingFunction(error)) {
      if (!warnedNoCached) {
        console.info("Cached Gemini tokens aren't stored until supabase/migrations/0010_cached_tokens.sql is run.");
      }
      warnedNoCached = true;
      ({ error } = await supabase.rpc("finish_ai_call", args));
    }
    if (error) console.warn("finish_ai_call failed:", error.message);
  } catch (e) {
    console.warn("finish_ai_call failed:", e);
  }
}

/**
 * Run one metered AI call. `fn` gets a Meter: pass `meter.add` as geminiJSON/geminiText's `onUsage`.
 * Throws AiBudgetError (429) when the student is at the limit for this action's weight; the call is
 * then never made. If fn throws, the reservation is marked failed (not counted) and the error rethrown.
 * Without migration 0004 the call runs unmetered (with a server warning) rather than breaking the app.
 */
/** A reserved call (its ai_usage id), or "unmetered" when migration 0004 isn't run yet. */
type Reservation = { id: string } | "unmetered";

/** Reserves one heavy or light call with reserve_ai_call; throws AiBudgetError when there's no room. */
async function reserveQuota(
  supabase: SupabaseClient,
  action: AiAction,
  weight: QuotaWeight,
  env: Record<string, string | undefined> | undefined,
  now: (() => Date) | undefined,
): Promise<Reservation> {
  const lim = aiLimits(env)[weight];
  const { data: id, error } = await supabase.rpc("reserve_ai_call", {
    p_action: action,
    p_weight: weight,
    p_limit: lim.limit,
    p_window: lim.interval,
  });
  if (error) {
    if (isMissingRelation(error)) {
      if (!warnedMissing) console.warn("AI usage limits are off: run supabase/migrations/0004_invites_usage.sql.");
      warnedMissing = true;
      return "unmetered";
    }
    console.error("reserve_ai_call failed:", error.message);
    throw new AiBudgetError(USAGE_CHECK_MESSAGE, 503, weight);
  }
  if (!id) {
    const at = now?.() ?? new Date();
    const quota = await readQuota(supabase, at);
    if (quota) {
      const b = quota[weight];
      const shown = { ...lim, limit: b.limit };
      throw new AiBudgetError(limitMessage(weight, shown, b.resetAt, at), 429, weight, b.resetAt);
    }
    const { rows } = await countedSince(supabase, new Date(at.getTime() - lim.windowMs), weight);
    const resetAt = resetTime(rows.map((r) => r.created_at), lim);
    throw new AiBudgetError(limitMessage(weight, lim, resetAt, at), 429, weight, resetAt);
  }
  return { id };
}

/** One rolling window of the tutor bucket: how many tutor calls it holds, and when a slot frees (or null). */
type TutorWindow = { used: number; limit: number; remaining: number; resetAt: string | null };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function tutorWindow(createdAts: string[], limit: number, windowMs: number, now: Date): TutorWindow {
  const times = createdAts.filter((t) => Date.parse(t) > now.getTime() - windowMs);
  const used = times.length;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetAt: used >= limit ? resetTime(times, { limit, windowMs, interval: "" }) : null,
  };
}

/**
 * The tutor's per-user limits: the ai_quotas overrides (migration 0013), or null when they can't be read
 * (0013 not run yet, or the read failed). Null means the tutor bucket isn't available.
 */
async function readTutorOverrides(supabase: SupabaseClient): Promise<{ hour: number | null; day: number | null } | null> {
  try {
    const { data, error } = await supabase.from("ai_quotas").select("tutor_hour_limit, tutor_day_limit").maybeSingle();
    if (error) {
      if (!isMissingRelation(error) && !isMissingColumn(error)) console.warn("ai_quotas tutor read failed:", error.message);
      return null;
    }
    const row = data as { tutor_hour_limit: number | null; tutor_day_limit: number | null } | null;
    return { hour: row?.tutor_hour_limit ?? null, day: row?.tutor_day_limit ?? null };
  } catch (e) {
    console.warn("ai_quotas tutor read failed:", e);
    return null;
  }
}

/** The tutor's hour and day windows for this user, or null when the bucket can't be read. */
async function tutorState(
  supabase: SupabaseClient,
  now: Date,
  env: Record<string, string | undefined> | undefined,
): Promise<{ hour: TutorWindow; day: TutorWindow } | null> {
  const cfg = tutorConfig(env).tutorLimits;
  try {
    const overrides = await readTutorOverrides(supabase);
    if (!overrides) return null;
    const { rows, error } = await countedSince(supabase, new Date(now.getTime() - DAY_MS), "tutor");
    if (error) {
      if (!isMissingRelation(error)) console.warn("tutor usage read failed:", error.message);
      return null;
    }
    const times = rows.map((r) => r.created_at);
    return {
      hour: tutorWindow(times, overrides.hour ?? cfg.hour, HOUR_MS, now),
      day: tutorWindow(times, overrides.day ?? cfg.day, DAY_MS, now),
    };
  } catch (e) {
    // The tutor bucket is extra information: a failed read must not fail the usage summary or a budget check.
    console.warn("tutor usage read failed:", e);
    return null;
  }
}

/** Reserves one tutor message with reserve_tutor_call. Before migration 0013 it falls back to the light bucket. */
async function reserveTutor(
  supabase: SupabaseClient,
  action: AiAction,
  env: Record<string, string | undefined> | undefined,
  now: (() => Date) | undefined,
): Promise<Reservation> {
  const cfg = tutorConfig(env).tutorLimits;
  const { data: id, error } = await supabase.rpc("reserve_tutor_call", {
    p_action: action,
    p_hour_limit: cfg.hour,
    p_day_limit: cfg.day,
  });
  if (error) {
    if (isMissingRelation(error)) {
      if (!warnedTutorFallback) {
        console.warn("Tutor limits are counted in the quick-action bucket: run supabase/migrations/0013_tutor_v2.sql.");
      }
      warnedTutorFallback = true;
      return reserveQuota(supabase, action, "light", env, now);
    }
    console.error("reserve_tutor_call failed:", error.message);
    throw new AiBudgetError(USAGE_CHECK_MESSAGE, 503, "tutor");
  }
  if (!id) {
    const at = now?.() ?? new Date();
    const state = await tutorState(supabase, at, env);
    const which: "hour" | "day" = state?.day.remaining === 0 ? "day" : "hour";
    const b = state ? state[which] : { limit: cfg.hour, resetAt: null };
    throw new AiBudgetError(tutorLimitMessage(which, b.limit, b.resetAt, at), 429, "tutor", b.resetAt);
  }
  return { id };
}

export async function withAiBudget<T>(
  supabase: SupabaseClient,
  opts: { action: AiAction; now?: () => Date; env?: Record<string, string | undefined> },
  fn: (meter: Meter) => Promise<T>,
): Promise<T> {
  const weight: AiWeight = AI_WEIGHTS[opts.action];
  const meter = newMeter();
  const reservation =
    weight === "tutor"
      ? await reserveTutor(supabase, opts.action, opts.env, opts.now)
      : await reserveQuota(supabase, opts.action, weight, opts.env, opts.now);
  if (reservation === "unmetered") return fn(meter);
  const id = reservation.id;
  let ok = false;
  try {
    const out = await fn(meter);
    ok = true;
    return out;
  } finally {
    const { promptTokens, outputTokens, totalTokens, cachedTokens, model } = meter.usage;
    await recordFinish(
      supabase,
      { p_id: id, p_status: ok ? "ok" : "failed", p_prompt: promptTokens, p_output: outputTokens, p_total: totalTokens, p_model: model },
      cachedTokens,
    );
  }
}

/** The JSON response for an AiBudgetError (null for any other error, which the route handles itself). */
export function budgetErrorResponse(e: unknown): NextResponse | null {
  if (!(e instanceof AiBudgetError)) return null;
  return NextResponse.json(
    { error: e.message, ...(e.status === 429 ? { limit: e.weight, resetAt: e.resetAt } : {}) },
    { status: e.status },
  );
}

/** The tutor's bucket in the shape /api/usage returns (null when it can't be read). */
function tutorBuckets(
  state: { hour: TutorWindow; day: TutorWindow } | null,
): { hour: TutorUsageBucket; day: TutorUsageBucket } | null {
  if (!state) return null;
  const out = (w: TutorWindow): TutorUsageBucket => ({ used: w.used, limit: w.limit, remaining: w.remaining, resets_at: w.resetAt });
  return { hour: out(state.hour), day: out(state.day) };
}

/**
 * What GET /api/usage returns: calls used, limit and left per bucket, plus when a full bucket frees up.
 * `tutor` is null until migration 0013 is run (the other buckets still show).
 */
export async function usageSummary(
  supabase: SupabaseClient,
  now = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<UsageSummary> {
  const tutor = tutorBuckets(await tutorState(supabase, now, env));
  const quota = await readQuota(supabase, now);
  if (quota) {
    const bucket = (b: QuotaBucket): UsageBucket => ({
      used: Math.max(0, b.limit - b.remaining),
      limit: b.limit,
      remaining: b.remaining,
      resetAt: b.remaining === 0 ? b.resetAt : null,
    });
    return { available: true, heavy: bucket(quota.heavy), light: bucket(quota.light), ...(tutor ? { tutor } : {}) };
  }
  // Before migration 0008: count the rolling windows in ai_usage.
  const limits = aiLimits(env);
  const longest = Math.max(limits.heavy.windowMs, limits.light.windowMs);
  const { rows, error } = await countedSince(supabase, new Date(now.getTime() - longest));
  if (error) {
    if (isMissingRelation(error)) return { available: false };
    throw error;
  }
  const bucket = (weight: QuotaWeight): UsageBucket => {
    const lim = limits[weight];
    const since = now.getTime() - lim.windowMs;
    const times = rows.filter((r) => r.weight === weight && Date.parse(r.created_at) > since).map((r) => r.created_at);
    return {
      used: times.length,
      limit: lim.limit,
      remaining: Math.max(0, lim.limit - times.length),
      resetAt: times.length >= lim.limit ? resetTime(times, lim) : null,
    };
  };
  return { available: true, heavy: bucket("heavy"), light: bucket("light"), ...(tutor ? { tutor } : {}) };
}
