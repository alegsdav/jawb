import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AI_WEIGHTS, AiBudgetError, aiLimits, budgetErrorResponse, limitMessage, resetTime, usageSummary, withAiBudget,
} from "@/lib/aiBudget";
import { readUsage } from "@/lib/gemini";
import { friendlyError } from "@/lib/api";
import { AI_LIMIT_MESSAGE } from "@/lib/gemini";

type Row = {
  id: string; weight: string; action: string; status: string; created_at: string; total_tokens: number; cached_tokens: number; model: string;
};

const intervalMs = (i: string) => {
  const [n, unit] = i.split(" ");
  return Number(n) * (unit.startsWith("hour") ? 3600000 : 60000);
};

/**
 * Fake Supabase with reserve_ai_call / finish_ai_call implemented like the SQL: the count and the
 * insert happen under a per-weight lock (the advisory lock), with an await in between that would let
 * parallel requests overshoot without it.
 */
type FakeOpts = {
  missing?: boolean;
  lock?: boolean;
  oldFinish?: boolean;
  /** reserve_tutor_call doesn't exist yet (migration 0013 not run). */
  noTutor?: boolean;
  /** ai_quotas has no tutor_* columns yet (migration 0013 not run). */
  noTutorColumns?: boolean;
  /** This user's ai_quotas tutor overrides. */
  tutorQuota?: { tutor_hour_limit?: number | null; tutor_day_limit?: number | null };
};

function fakeDb(clock: { now: number }, opts: FakeOpts = {}) {
  const rows: Row[] = [];
  /** Every finish_ai_call argument list, in order (for the p_cached checks). */
  const finishCalls: Record<string, unknown>[] = [];
  const locks: Record<string, Promise<unknown>> = {};
  let n = 0;
  const reserve = async (a: Record<string, unknown>) => {
    const since = clock.now - intervalMs(String(a.p_window));
    const used = rows.filter(
      (r) => r.weight === a.p_weight && (r.status === "pending" || r.status === "ok") && Date.parse(r.created_at) > since,
    ).length;
    await new Promise((r) => setTimeout(r, 1)); // between the count and the insert
    if (used >= Number(a.p_limit)) return { data: null, error: null };
    const id = `r${++n}`;
    rows.push({
      id, weight: String(a.p_weight), action: String(a.p_action), status: "pending", created_at: new Date(clock.now).toISOString(),
      total_tokens: 0, cached_tokens: 0, model: "",
    });
    return { data: id, error: null };
  };
  /** reserve_tutor_call, as in 0013: the user's override wins; a row counts while pending or ok. */
  const tutorReserve = async (a: Record<string, unknown>) => {
    const hourLim = opts.tutorQuota?.tutor_hour_limit ?? Number(a.p_hour_limit);
    const dayLim = opts.tutorQuota?.tutor_day_limit ?? Number(a.p_day_limit);
    const counted = rows.filter((r) => r.weight === "tutor" && (r.status === "pending" || r.status === "ok"));
    const hourUsed = counted.filter((r) => Date.parse(r.created_at) > clock.now - 3600000).length;
    const dayUsed = counted.filter((r) => Date.parse(r.created_at) > clock.now - 86400000).length;
    await new Promise((r) => setTimeout(r, 1));
    if (hourUsed >= hourLim || dayUsed >= dayLim) return { data: null, error: null };
    const id = `r${++n}`;
    rows.push({
      id, weight: "tutor", action: String(a.p_action), status: "pending", created_at: new Date(clock.now).toISOString(),
      total_tokens: 0, cached_tokens: 0, model: "",
    });
    return { data: id, error: null };
  };
  const client = {
    rows,
    rpc(name: string, a: Record<string, unknown>) {
      if (opts.missing) return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
      if (name === "reserve_tutor_call") {
        if (opts.noTutor) {
          return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.reserve_tutor_call" } });
        }
        return tutorReserve(a);
      }
      if (name === "reserve_ai_call") {
        if (opts.lock === false) return reserve(a);
        const key = String(a.p_weight);
        const run = (locks[key] ?? Promise.resolve()).then(() => reserve(a));
        locks[key] = run.catch(() => {});
        return run;
      }
      if (name === "finish_ai_call") {
        finishCalls.push(a);
        // Before migration 0010 the function has no p_cached argument, so PostgREST can't find that signature.
        if (opts.oldFinish && "p_cached" in a) {
          return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.finish_ai_call in the schema cache" } });
        }
        const r = rows.find((x) => x.id === a.p_id && x.status === "pending");
        if (r) {
          Object.assign(r, {
            status: a.p_status === "ok" ? "ok" : "failed", total_tokens: a.p_total, model: a.p_model, cached_tokens: Number(a.p_cached ?? 0),
          });
        }
        return Promise.resolve({ data: null, error: null });
      }
      throw new Error(`unexpected rpc ${name}`);
    },
    finishCalls,
    from(table = "ai_usage") {
      const f: { statuses?: string[]; since?: string; weight?: string; table: string; cols?: string } = { table };
      const q = {
        select: (cols?: string) => ((f.cols = cols), q),
        in: (_k: string, v: string[]) => ((f.statuses = v), q),
        gt: (_k: string, v: string) => ((f.since = v), q),
        eq: (_k: string, v: string) => ((f.weight = v), q),
        order: () => q,
        maybeSingle: () => {
          // ai_quotas: the tutor overrides (migration 0013), or no per-user row for the heavy/light read.
          if (f.table === "ai_quotas" && f.cols?.includes("tutor_")) {
            if (opts.noTutorColumns) {
              return Promise.resolve({ data: null, error: { code: "42703", message: 'column "tutor_hour_limit" does not exist' } });
            }
            return Promise.resolve({ data: opts.tutorQuota ?? null, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (res: (v: unknown) => unknown) => {
          if (opts.missing) return Promise.resolve({ data: null, error: { code: "42P01", message: "relation does not exist" } }).then(res);
          const data = rows
            .filter((r) => (!f.statuses || f.statuses.includes(r.status)) && (!f.since || r.created_at > f.since) && (!f.weight || r.weight === f.weight))
            .map((r) => ({ weight: r.weight, created_at: r.created_at }));
          return Promise.resolve({ data, error: null }).then(res);
        },
      };
      return q;
    },
  };
  return client;
}

const asClient = (db: ReturnType<typeof fakeDb>) => db as unknown as SupabaseClient;
const T0 = Date.parse("2026-11-14T12:00:00Z");
const env = { AI_HEAVY_PER_DAY: "3", AI_LIGHT_PER_HOUR: "5" };

afterEach(() => vi.restoreAllMocks());

describe("weights and limits", () => {
  it("keeps every action's weight in one table, with the documented defaults", () => {
    expect(AI_WEIGHTS).toMatchObject({
      analyze: "heavy", reanalyze: "heavy", master_review: "heavy", parse_resume: "heavy", builder_draft: "heavy",
      intake_meta: "light", cover_letter: "light", coach_examples: "light", coach_questions: "light", extract_facts: "light",
      tutor_message: "tutor", tutor_react: "tutor", tutor_onboard: "heavy",
    });
    expect(aiLimits({})).toEqual({
      heavy: { limit: 10, windowMs: 86400000, interval: "24 hours" },
      light: { limit: 120, windowMs: 3600000, interval: "60 minutes" },
    });
    expect(aiLimits({ AI_HEAVY_PER_DAY: "4", AI_LIGHT_PER_HOUR: "nope" })).toMatchObject({ heavy: { limit: 4 }, light: { limit: 120 } });
  });
});

describe("withAiBudget", () => {
  it("allows calls up to the cap, then refuses with a 429 that says which limit and when it frees up", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    const run = vi.fn(async () => "ok");
    for (let i = 0; i < 3; i++) {
      clock.now = T0 + i * 3600000; // one an hour
      await expect(withAiBudget(asClient(db), { action: "analyze", env, now: () => new Date(clock.now) }, run)).resolves.toBe("ok");
    }
    clock.now = T0 + 3 * 3600000;
    const err = await withAiBudget(asClient(db), { action: "reanalyze", env, now: () => new Date(clock.now) }, run).catch((e) => e);
    expect(err).toBeInstanceOf(AiBudgetError);
    expect(err.status).toBe(429);
    expect(err.weight).toBe("heavy");
    // The oldest counted call (T0) ages out 24h later: 21 hours from now.
    expect(err.resetAt).toBe(new Date(T0 + 86400000).toISOString());
    expect(err.message).toMatch(/all 3 of your analyses/);
    expect(err.message).toMatch(/in about 21 hours/);
    expect(err.message).not.toBe(AI_LIMIT_MESSAGE);
    expect(run).toHaveBeenCalledTimes(3);
    // A full day after the first call there's room again.
    clock.now = T0 + 86400000 + 1000;
    await expect(withAiBudget(asClient(db), { action: "analyze", env }, run)).resolves.toBe("ok");
  });

  it("parallel requests can't go over the cap (the reservation is atomic)", async () => {
    const db = fakeDb({ now: T0 });
    const run = vi.fn(async () => "ok");
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => withAiBudget(asClient(db), { action: "analyze", env }, run)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(5);
    expect(run).toHaveBeenCalledTimes(3);
    expect(db.rows.filter((r) => r.status === "ok")).toHaveLength(3);
  });

  it("(why the lock matters) without it, parallel requests overshoot", async () => {
    const db = fakeDb({ now: T0 }, { lock: false });
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => withAiBudget(asClient(db), { action: "analyze", env }, async () => 1)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBeGreaterThan(3);
    // The SQL function takes a per-user, per-weight advisory lock around the count and insert.
    const sql = readFileSync("supabase/migrations/0004_invites_usage.sql", "utf8");
    expect(sql).toMatch(/pg_advisory_xact_lock\(hashtextextended\('ai_usage:' \|\| v_uid::text \|\| ':' \|\| p_weight/);
  });

  it("a failed call isn't counted (provider outages don't use up the limit) and the error is rethrown", async () => {
    const db = fakeDb({ now: T0 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) {
      await expect(
        withAiBudget(asClient(db), { action: "analyze", env }, async () => {
          throw new Error("The AI service is having trouble. Try again in a minute.");
        }),
      ).rejects.toThrow("The AI service is having trouble");
    }
    expect(db.rows.map((r) => r.status)).toEqual(["failed", "failed", "failed", "failed", "failed"]);
    await expect(withAiBudget(asClient(db), { action: "analyze", env }, async () => "ok")).resolves.toBe("ok");
  });

  it("records token counts and the model from the meter", async () => {
    const db = fakeDb({ now: T0 });
    await withAiBudget(asClient(db), { action: "coach_examples", env }, async (meter) => {
      meter.add({ promptTokens: 100, outputTokens: 20, totalTokens: 120, cachedTokens: 0, model: "gemini-x" });
      meter.add({ promptTokens: 5, outputTokens: 5, totalTokens: 10, cachedTokens: 0 });
      return null;
    });
    expect(db.rows[0]).toMatchObject({ weight: "light", action: "coach_examples", status: "ok", total_tokens: 130, model: "gemini-x" });
  });

  it("sums cached prompt tokens across the calls inside one budgeted call", async () => {
    const db = fakeDb({ now: T0 });
    await withAiBudget(asClient(db), { action: "analyze", env }, async (meter) => {
      meter.add({ promptTokens: 1000, outputTokens: 10, totalTokens: 1010, cachedTokens: 800 });
      meter.add({ promptTokens: 500, outputTokens: 10, totalTokens: 510, cachedTokens: 0 });
      meter.add({ promptTokens: 900, outputTokens: 10, totalTokens: 910, cachedTokens: 600 });
      return null;
    });
    expect(db.rows[0]).toMatchObject({ status: "ok", total_tokens: 2430, cached_tokens: 1400 });
    expect(db.finishCalls[0]).toMatchObject({ p_cached: 1400 });
  });

  it("if the database predates migration 0010, retries finish_ai_call without p_cached and still records the call", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ now: T0 }, { oldFinish: true });
    await withAiBudget(asClient(db), { action: "analyze", env }, async (meter) => {
      meter.add({ promptTokens: 40, outputTokens: 4, totalTokens: 44, cachedTokens: 30 });
      return "ok";
    });
    await withAiBudget(asClient(db), { action: "analyze", env }, async (meter) => {
      meter.add({ promptTokens: 8, outputTokens: 2, totalTokens: 10, cachedTokens: 0 });
      return "ok";
    });
    // Each call: one attempt with p_cached (refused), then one retry without it.
    expect(db.finishCalls.map((a) => "p_cached" in a)).toEqual([true, false, true, false]);
    expect(db.rows.map((r) => [r.status, r.total_tokens, r.cached_tokens])).toEqual([["ok", 44, 0], ["ok", 10, 0]]);
    // The missing-migration note is logged once, not per call, and is not a warning.
    expect(info.mock.calls.filter((c) => /0010_cached_tokens\.sql/.test(String(c[0]))).length).toBeLessThanOrEqual(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("heavy and light have separate caps and windows (24 hours vs 60 minutes)", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    const ok = async () => "ok";
    for (let i = 0; i < 5; i++) await withAiBudget(asClient(db), { action: "extract_facts", env }, ok);
    await expect(withAiBudget(asClient(db), { action: "cover_letter", env }, ok)).rejects.toMatchObject({ status: 429, weight: "light" });
    // Light is full; heavy is untouched.
    await expect(withAiBudget(asClient(db), { action: "parse_resume", env }, ok)).resolves.toBe("ok");
    // An hour later the light window has rolled over; the heavy call from an hour ago still counts.
    clock.now = T0 + 3600000 + 1000;
    await expect(withAiBudget(asClient(db), { action: "coach_questions", env }, ok)).resolves.toBe("ok");
    const sum = await usageSummary(asClient(db), new Date(clock.now), env);
    expect(sum).toEqual({
      available: true,
      heavy: { used: 1, limit: 3, remaining: 2, resetAt: null },
      light: { used: 1, limit: 5, remaining: 4, resetAt: null },
      tutor: {
        hour: { used: 0, limit: 60, remaining: 60, resetAt: null },
        day: { used: 0, limit: 300, remaining: 300, resetAt: null },
      },
    });
  });

  it("the light-limit message names the quick actions", async () => {
    const db = fakeDb({ now: T0 });
    for (let i = 0; i < 5; i++) await withAiBudget(asClient(db), { action: "coach_examples", env, now: () => new Date(T0) }, async () => 1);
    const err = await withAiBudget(asClient(db), { action: "coach_examples", env, now: () => new Date(T0 + 50 * 60000) }, async () => 1).catch((e) => e);
    expect(err.message).toBe(
      "You've reached your limit of 5 quick AI actions per hour (coaching, cover letters and job details). More open up in about 10 minutes.",
    );
    // Our API client keeps it as written (it's a plain sentence).
    expect(friendlyError(err.message)).toBe(err.message);
    const res = budgetErrorResponse(err)!;
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: err.message, limit: "light" });
  });

  it("without migration 0004 the call runs unmetered instead of breaking", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ now: T0 }, { missing: true });
    await expect(withAiBudget(asClient(db), { action: "analyze", env }, async () => "ran")).resolves.toBe("ran");
    expect(await usageSummary(asClient(db), new Date(T0), env)).toEqual({ available: false });
  });

  it("a database error while reserving is a 503 with a plain message (the AI isn't called)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = { rpc: async () => ({ data: null, error: { code: "08006", message: "connection failure" } }) } as unknown as SupabaseClient;
    const run = vi.fn();
    const err = await withAiBudget(client, { action: "analyze", env }, run).catch((e) => e);
    expect(err).toMatchObject({ status: 503, message: "Couldn't check your AI usage. Check your connection and try again." });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("tutor bucket (migration 0013)", () => {
  const tenv = { AI_HEAVY_PER_DAY: "3", AI_LIGHT_PER_HOUR: "5", TUTOR_HOUR_LIMIT: "3", TUTOR_DAY_LIMIT: "5" };
  const ok = async () => "ok";

  it("counts tutor messages in their own hour and day caps", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    for (let i = 0; i < 3; i++) {
      clock.now = T0 + i * 1000; // three within seconds: all in the hour window
      await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok)).resolves.toBe("ok");
    }
    clock.now = T0 + 3000;
    const err = await withAiBudget(asClient(db), { action: "tutor_react", env: tenv, now: () => new Date(clock.now) }, ok).catch((e) => e);
    expect(err).toBeInstanceOf(AiBudgetError);
    expect(err).toMatchObject({ status: 429, weight: "tutor" });
    expect(err.message).toBe("You've reached your limit of 3 tutor messages per hour. More open up in about an hour.");
    expect(err.resetAt).toBe(new Date(T0 + 3600000).toISOString());
    expect(db.rows.every((r) => r.weight === "tutor")).toBe(true);
    // An hour after the first call the window has moved past them, and the day cap (5) still has room.
    clock.now = T0 + 3600000 + 1000;
    await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok)).resolves.toBe("ok");
  });

  it("the day cap refuses with its own message and the time the oldest call ages out", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    const env = { ...tenv, TUTOR_HOUR_LIMIT: "60", TUTOR_DAY_LIMIT: "2" };
    await withAiBudget(asClient(db), { action: "tutor_message", env, now: () => new Date(clock.now) }, ok);
    clock.now = T0 + 3600000;
    await withAiBudget(asClient(db), { action: "tutor_message", env, now: () => new Date(clock.now) }, ok);
    clock.now = T0 + 2 * 3600000;
    const err = await withAiBudget(asClient(db), { action: "tutor_message", env, now: () => new Date(clock.now) }, ok).catch((e) => e);
    expect(err.message).toBe("You've used all 2 of your tutor messages for the last 24 hours. The next one opens up in about 22 hours.");
    expect(err.resetAt).toBe(new Date(T0 + 86400000).toISOString());
  });

  it("per-user overrides in ai_quotas win over the config limits, and 0 turns the bucket off", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock, { tutorQuota: { tutor_hour_limit: 1, tutor_day_limit: null } });
    await withAiBudget(asClient(db), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok);
    await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok)).rejects.toMatchObject({
      status: 429, weight: "tutor",
    });

    const off = fakeDb(clock, { tutorQuota: { tutor_day_limit: 0 } });
    const err = await withAiBudget(asClient(off), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok).catch((e) => e);
    expect(err.message).toBe("Tutor messages are turned off for your account.");
  });

  it("tutor calls don't use up the quick-action or analysis buckets", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    await withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok);
    const sum = await usageSummary(asClient(db), new Date(clock.now), tenv);
    expect(sum).toMatchObject({
      available: true,
      heavy: { used: 0 },
      light: { used: 0 },
      tutor: { hour: { used: 1, limit: 3, remaining: 2, resetAt: null }, day: { used: 1, limit: 5, remaining: 4, resetAt: null } },
    });
    // The tutor buckets have the same camelCase shape as heavy and light (no snake_case keys).
    const tut = sum.available ? sum.tutor : undefined;
    expect(Object.keys(tut!.hour).sort()).toEqual(["limit", "remaining", "resetAt", "used"]);
    expect(Object.keys(tut!.day).sort()).toEqual(["limit", "remaining", "resetAt", "used"]);
  });

  it("the summary's tutor hour bucket says when a full hour frees up", async () => {
    const clock = { now: T0 };
    const db = fakeDb(clock);
    for (let i = 0; i < 3; i++) {
      clock.now = T0 + i * 1000;
      await withAiBudget(asClient(db), { action: "tutor_message", env: tenv, now: () => new Date(clock.now) }, ok);
    }
    const sum = await usageSummary(asClient(db), new Date(T0 + 5000), tenv);
    expect(sum).toMatchObject({ tutor: { hour: { used: 3, limit: 3, remaining: 0, resetAt: new Date(T0 + 3600000).toISOString() } } });
  });

  it("a failed tutor call isn't counted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ now: T0 });
    for (let i = 0; i < 3; i++) {
      await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, async () => { throw new Error("down"); })).rejects.toThrow("down");
    }
    await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok)).resolves.toBe("ok");
  });

  it("before migration 0013 tutor calls are counted in the light bucket, with one warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ now: T0 }, { noTutor: true });
    for (let i = 0; i < 3; i++) await withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok);
    expect(db.rows.map((r) => r.weight)).toEqual(["light", "light", "light"]);
    // The light cap is 5 (tenv), so a fourth and fifth still go through and a sixth is refused as a light limit.
    await withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok);
    await withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok);
    await expect(withAiBudget(asClient(db), { action: "tutor_message", env: tenv }, ok)).rejects.toMatchObject({ status: 429, weight: "light" });
    expect(warn.mock.calls.filter((c) => /0013_tutor_v2\.sql/.test(String(c[0]))).length).toBeLessThanOrEqual(1);
  });

  it("the summary has no tutor bucket (the rest still shows) when 0013's columns aren't there", async () => {
    const db = fakeDb({ now: T0 }, { noTutorColumns: true });
    const sum = await usageSummary(asClient(db), new Date(T0), tenv);
    expect(sum).toEqual({
      available: true,
      heavy: { used: 0, limit: 3, remaining: 3, resetAt: null },
      light: { used: 0, limit: 5, remaining: 5, resetAt: null },
    });
    expect(sum).not.toHaveProperty("tutor");
  });

  it("a tutor call with no database rows at all runs unmetered", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = fakeDb({ now: T0 }, { missing: true });
    await expect(withAiBudget(asClient(db), { action: "tutor_react", env: tenv }, async () => "ran")).resolves.toBe("ran");
  });
});

describe("helpers", () => {
  it("resetTime: when enough calls age out to get back under the limit", () => {
    const lim = { limit: 2, windowMs: 1000, interval: "" };
    expect(resetTime(["2026-01-01T00:00:00.000Z"], lim)).toBeNull();
    expect(resetTime(["2026-01-01T00:00:00.500Z", "2026-01-01T00:00:00.100Z"], lim)).toBe("2026-01-01T00:00:01.100Z");
    expect(resetTime(["2026-01-01T00:00:00.100Z", "2026-01-01T00:00:00.200Z", "2026-01-01T00:00:00.300Z"], lim)).toBe(
      "2026-01-01T00:00:01.200Z",
    );
  });

  it("limitMessage without a known reset time", () => {
    expect(limitMessage("heavy", { limit: 10, windowMs: 0, interval: "" }, null)).toMatch(/opens up later\.$/);
  });

  it("readUsage maps Gemini's usageMetadata", () => {
    expect(readUsage({ usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 20 }, modelVersion: "m-1" })).toEqual({
      promptTokens: 12, outputTokens: 3, totalTokens: 20, cachedTokens: 0, model: "m-1",
    });
    expect(readUsage({}, "fallback")).toEqual({ promptTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0, model: "fallback" });
    expect(readUsage({ usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 6 } }).totalTokens).toBe(10);
  });

  it("readUsage reads cachedContentTokenCount (0 when absent or not a number)", () => {
    expect(
      readUsage({ usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 5, totalTokenCount: 905, cachedContentTokenCount: 700 } }).cachedTokens,
    ).toBe(700);
    expect(readUsage({ usageMetadata: { promptTokenCount: 9, cachedContentTokenCount: "x" } }).cachedTokens).toBe(0);
    expect(readUsage({ usageMetadata: { promptTokenCount: 9 } }).cachedTokens).toBe(0);
  });
});

describe("geminiText reports usage without changing what it returns", () => {
  it("calls onUsage with the response's token counts", async () => {
    process.env.GEMINI_API_KEY = "test";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }],
            usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, totalTokenCount: 9, cachedContentTokenCount: 4 },
          }),
        ),
      ),
    );
    const { geminiJSON } = await import("@/lib/gemini");
    const seen: unknown[] = [];
    await expect(geminiJSON("p", { onUsage: (u) => seen.push(u) })).resolves.toEqual({ a: 1 });
    await expect(geminiJSON("p")).resolves.toEqual({ a: 1 }); // old call shape still works
    expect(seen).toEqual([expect.objectContaining({ promptTokens: 7, outputTokens: 2, totalTokens: 9, cachedTokens: 4 })]);
    vi.unstubAllGlobals();
  });
});
