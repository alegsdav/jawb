import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAiBudget } from "../aiBudget";
import { isMissingColumn, isMissingRelation, isUniqueViolation } from "../db";
import { FACT_COLS } from "../factStore";
import { normalizeResume, emptyResume } from "../resume";
import type { Fact, Resume } from "../types";
import { postingBreakdownSchema } from "../posting/breakdown";
import { matchMapSchema } from "../posting/match";
import { normalizeResearch } from "../research";
import type { CreateExperience, TutorActionResult } from "./actions";
import type { ThreadQuery, ThreadResponse } from "./api-contract";
import { embedText } from "./embed";
import { saveTutorFact } from "./memory";
import { supabaseMemoryStore } from "./memoryStore";
import { MessageIdTakenError, TutorSchemaMissingError, type JobTutorData, type NewMessage, type TutorContextData, type TutorDeps } from "./runtime";
import { MASTER_SCOPE, type Experience, type TutorMessage, type TutorPriorities, type TutorProfile, type TutorScope, type TutorSettings } from "./types";

/**
 * The Supabase side of the tutor's runtime (migration 0012). Every query runs as the signed-in student under RLS;
 * `userId` is written on inserts so the row's owner is explicit. A missing table or column is reported as
 * TutorSchemaMissingError (the routes answer 503 with the migration to run).
 */

const EXPERIENCE_COLS = "id, kind, title, org, dates, location, entry_id, created_at, updated_at";
const MESSAGE_COLS = "id, role, content, actions, created_at";
const PROFILE_COLS = "summary, goals, avoid, skills, settings, priorities, data_consent, onboarded_at, day_summary, updated_at";
const CONTENT_CAP = 20000;
const HISTORY_FETCH = 20;

type Row = Record<string, unknown>;

function check(error: { message: string; code?: string } | null, what: string): void {
  if (!error) return;
  if (isMissingRelation(error) || isMissingColumn(error)) throw new TutorSchemaMissingError();
  throw new Error(`Couldn't ${what}: ${error.message}`);
}

const emptyProfile = (): TutorProfile => ({
  summary: "",
  goals: [],
  avoid: [],
  skills: [],
  settings: {},
  priorities: { strengths: [], gaps: [], weakest_bullet_ids: [] },
  data_consent: false,
  onboarded_at: null,
});

const asMessage = (r: Row): TutorMessage => ({
  id: r.id as string,
  role: r.role as "user" | "assistant",
  content: r.content as string,
  actions: (r.actions as TutorActionResult[] | null) ?? [],
  created_at: r.created_at as string,
});

const startOfUtcDay = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

export class JobNotFoundError extends Error {
  constructor() {
    super("That job wasn't found.");
    this.name = "JobNotFoundError";
  }
}

export class JobCopyMissingError extends Error {
  constructor() {
    super("This job's resume isn't set up yet. Reload the job page and try again.");
    this.name = "JobCopyMissingError";
  }
}

export async function assertJobExists(supabase: SupabaseClient, jobId: string): Promise<void> {
  const [job, copy] = await Promise.all([
    supabase.from("jobs").select("id").eq("id", jobId).maybeSingle(),
    supabase.from("resumes").select("id").eq("job_id", jobId).maybeSingle(),
  ]);
  check(job.error, "load the job");
  check(copy.error, "load the job's resume");
  if (!job.data) throw new JobNotFoundError();
  if (!copy.data) throw new JobCopyMissingError();
}

export async function readJobRow(supabase: SupabaseClient, jobId: string) {
  const full = await supabase.from("jobs").select("id, title, company, location, status, deadline, name, research").eq("id", jobId).maybeSingle();
  if (!full.error || !isMissingColumn(full.error)) return full;
  const withResearch = await supabase.from("jobs").select("id, title, company, location, status, deadline, research").eq("id", jobId).maybeSingle();
  if (!withResearch.error || !isMissingColumn(withResearch.error)) return withResearch;
  const withDeadline = await supabase.from("jobs").select("id, title, company, location, status, deadline").eq("id", jobId).maybeSingle();
  if (!withDeadline.error || !isMissingColumn(withDeadline.error)) return withDeadline;
  return supabase.from("jobs").select("id, title, company, location, status").eq("id", jobId).maybeSingle();
}

async function loadJobTutorData(supabase: SupabaseClient, userId: string, jobId: string): Promise<{ job: JobTutorData; tutorSummary: string }> {
  const [jobRes, tailoringRes, bullets] = await Promise.all([
    readJobRow(supabase, jobId),
    supabase.from("job_tailoring").select("posting_breakdown, match_map, tutor_summary").eq("job_id", jobId).maybeSingle(),
    supabaseMemoryStore(supabase).listBullets(userId),
  ]);
  check(jobRes.error, "load the job");
  check(tailoringRes.error, "load the job's tailoring");
  const job = jobRes.data as {
    id: string;
    title: string;
    company: string;
    location?: string | null;
    status?: string | null;
    deadline?: string | null;
    name?: string | null;
    research?: unknown;
  } | null;
  if (!job) throw new JobNotFoundError();
  const tailoring = (tailoringRes.data ?? {}) as Row;
  const breakdown = postingBreakdownSchema.safeParse(tailoring.posting_breakdown);
  const match = matchMapSchema.safeParse(tailoring.match_map);
  const research = normalizeResearch(job.research);
  return {
    job: {
      id: job.id,
      title: job.title,
      company: job.company,
      name: job.name ?? null,
      location: job.location ?? "",
      status: job.status ?? "",
      deadline: job.deadline ?? null,
      breakdown: breakdown.success ? breakdown.data : null,
      match: match.success ? match.data : null,
      savedBullets: bullets.map((b) => ({ id: b.id, text: b.text })),
      research: research ? { phrases: research.phrases, values: research.values, notes: research.notes } : null,
    },
    tutorSummary: (tailoring.tutor_summary as string) ?? "",
  };
}

type ThreadFilterBuilder = { is(column: string, value: null): unknown; eq(column: string, value: string): unknown };

export function scopeThread<Q>(q: Q, scope: TutorScope): Q {
  const builder = q as unknown as ThreadFilterBuilder;
  return (scope.kind === "master" ? builder.is("job_id", null) : builder.eq("job_id", scope.job_id)) as Q;
}

export function jobOpenerMessageId(userId: string, jobId: string): string {
  const hex = createHash("sha256").update(`job-opener:${userId}:${jobId}`).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const SKILLS_LIMIT = 50;

export async function retryOnLostRace(attempt: () => Promise<boolean>, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (await attempt()) return true;
  }
  return false;
}

export function createSupabaseTutorDeps(supabase: SupabaseClient, userId: string, scope: TutorScope = MASTER_SCOPE): TutorDeps {
  const profileRow = async () => {
    const { data, error } = await supabase.from("tutor_profile").select(PROFILE_COLS).maybeSingle();
    check(error, "load your tutor profile");
    return data as Row | null;
  };
  const upsertProfile = async (patch: Row) => {
    const { error } = await supabase.from("tutor_profile").upsert({ user_id: userId, ...patch }, { onConflict: "user_id" });
    check(error, "save your tutor profile");
  };
  const updateProfileIfUnchanged = async (updatedAt: string, patch: Row): Promise<boolean> => {
    const { data, error } = await supabase
      .from("tutor_profile")
      .update(patch)
      .eq("user_id", userId)
      .eq("updated_at", updatedAt)
      .select("user_id");
    check(error, "save your tutor profile");
    return (data ?? []).length > 0;
  };

  return {
    async loadContext(): Promise<TutorContextData> {
      const [p, exps, facts, master, hist, todayCount, jobData] = await Promise.all([
        profileRow(),
        supabase.from("experiences").select(EXPERIENCE_COLS).order("created_at", { ascending: true }),
        supabase.from("facts").select(FACT_COLS).order("created_at", { ascending: true }),
        scope.kind === "job"
          ? supabase.from("resumes").select("content").eq("job_id", scope.job_id).maybeSingle()
          : supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
        scopeThread(
          supabase.from("tutor_messages").select(MESSAGE_COLS).order("created_at", { ascending: false }).limit(HISTORY_FETCH),
          scope,
        ),
        scopeThread(
          scope.kind === "job"
            ? supabase.from("tutor_messages").select("id", { count: "exact", head: true }).eq("role", "user")
            : supabase.from("tutor_messages").select("id", { count: "exact", head: true }).eq("role", "user").gte("created_at", startOfUtcDay()),
          scope,
        ),
        scope.kind === "job" ? loadJobTutorData(supabase, userId, scope.job_id) : Promise.resolve(null),
      ]);
      check(exps.error, "load your experiences");
      check(facts.error, "load your facts");
      check(hist.error, "load the conversation");
      check(todayCount.error, "count today's messages");
      check(master.error, "load your resume");
      if (scope.kind === "job" && !master.data) throw new JobNotFoundError();
      const profile = p
        ? {
            summary: (p.summary as string) ?? "",
            goals: (p.goals as string[]) ?? [],
            avoid: (p.avoid as string[]) ?? [],
            skills: (p.skills as string[]) ?? [],
            settings: (p.settings as TutorSettings) ?? {},
            priorities: ((p.priorities as TutorPriorities) ?? emptyProfile().priorities),
            data_consent: Boolean(p.data_consent),
            onboarded_at: (p.onboarded_at as string | null) ?? null,
          }
        : emptyProfile();
      const masterRow = master.data as { content: unknown } | null;
      const resume: Resume = masterRow ? normalizeResume(masterRow.content) : emptyResume();
      return {
        profile,
        daySummary: jobData ? jobData.tutorSummary : p ? ((p.day_summary as string) ?? "") : "",
        todayUserTurns: todayCount.count ?? 0,
        experiences: (exps.data ?? []) as Experience[],
        facts: (facts.data ?? []) as Fact[],
        master: resume,
        history: ((hist.data ?? []) as Row[]).map(asMessage).reverse(),
        ...(jobData ? { job: jobData.job } : {}),
      };
    },

    async saveMessage(m: NewMessage): Promise<TutorMessage> {
      const { data, error } = await supabase
        .from("tutor_messages")
        .insert({
          ...(m.opener && scope.kind === "job" ? { id: jobOpenerMessageId(userId, scope.job_id) } : {}),
          user_id: userId,
          job_id: scope.kind === "job" ? scope.job_id : null,
          role: m.role,
          content: m.content.slice(0, CONTENT_CAP),
          actions: m.actions,
        })
        .select(MESSAGE_COLS)
        .single();
      if (m.opener && isUniqueViolation(error)) throw new MessageIdTakenError();
      check(error, "save the message");
      return asMessage(data as Row);
    },

    async findOpener(): Promise<TutorMessage | null> {
      const { data, error } = await scopeThread(supabase.from("tutor_messages").select(MESSAGE_COLS), scope)
        .eq("role", "assistant")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      check(error, "load the opener");
      return data ? asMessage(data as Row) : null;
    },

    async hasAnyMessage(): Promise<boolean> {
      const { data, error } = await scopeThread(supabase.from("tutor_messages").select("id"), scope).limit(1).maybeSingle();
      check(error, "load the conversation");
      return data !== null;
    },

    async saveFact(input, embed) {
      // embed defaults to Gemini's embedding (embedText); a failed embedding saves the fact without one.
      return saveTutorFact(supabaseMemoryStore(supabase), userId, input, embed ?? ((t) => embedText(t)));
    },

    async updateFact(fact_id, text) {
      const { data, error } = await supabase.from("facts").update({ text }).eq("id", fact_id).select(FACT_COLS).single();
      check(error, "update the fact");
      return data as Fact;
    },

    async linkFact(fact_id, experience_id, entry_id) {
      const { data, error } = await supabase
        .from("facts")
        .update({ experience_id, entry_id })
        .eq("id", fact_id)
        .select(FACT_COLS)
        .single();
      check(error, "link the fact");
      return data as Fact;
    },

    async loadVectors() {
      const store = supabaseMemoryStore(supabase);
      const [facts, experiences] = await Promise.all([store.listFactEmbeddings(userId), store.listExperienceEmbeddings(userId)]);
      return { facts, experiences };
    },

    async saveExperienceVector(experience_id, vector) {
      await supabaseMemoryStore(supabase).setExperienceEmbedding(userId, experience_id, vector);
    },

    async createExperience(e: CreateExperience) {
      const { data, error } = await supabase
        .from("experiences")
        .insert({ user_id: userId, kind: e.kind, title: e.title, org: e.org ?? null, dates: e.dates ?? null, location: e.location ?? null, entry_id: null })
        .select(EXPERIENCE_COLS)
        .single();
      check(error, "save the experience");
      return data as Experience;
    },

    async setGoals(goals) {
      await upsertProfile({ goals });
    },

    async addSkill(name) {
      let result = { added: false, full: false };
      const saved = await retryOnLostRace(async () => {
        const row = await profileRow();
        const current = ((row?.skills as string[] | null) ?? []).filter((s): s is string => typeof s === "string");
        const key = name.trim().toLowerCase();
        if (current.some((s) => s.trim().toLowerCase() === key)) return true;
        if (current.length >= SKILLS_LIMIT) {
          result = { added: false, full: true };
          return true;
        }
        const skills = [...current, name];
        if (!row) {
          await upsertProfile({ skills });
          result = { added: true, full: false };
          return true;
        }
        const written = await updateProfileIfUnchanged(row.updated_at as string, { skills });
        if (written) result = { added: true, full: false };
        return written;
      });
      if (!saved) throw new Error("save your skills");
      return result;
    },

    async setSettings(settings) {
      const saved = await retryOnLostRace(async () => {
        const row = await profileRow();
        const merged = { ...((row?.settings as TutorSettings) ?? {}), ...settings };
        if (!row) {
          await upsertProfile({ settings: merged });
          return true;
        }
        return updateProfileIfUnchanged(row.updated_at as string, { settings: merged });
      });
      if (!saved) throw new Error("save your settings");
    },

    async setDaySummary(summary) {
      if (scope.kind === "job") {
        const { error } = await supabase
          .from("job_tailoring")
          .upsert({ job_id: scope.job_id, user_id: userId, tutor_summary: summary }, { onConflict: "job_id" });
        check(error, "save the job tutor's summary");
        return;
      }
      await upsertProfile({ day_summary: summary, day_summary_at: new Date().toISOString().slice(0, 10) });
    },

    async claimOnboarding() {
      const { error: rowError } = await supabase
        .from("tutor_profile")
        .upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
      check(rowError, "start your tutor profile");
      const { data, error } = await supabase
        .from("tutor_profile")
        .update({ onboarded_at: new Date().toISOString() })
        .eq("user_id", userId)
        .is("onboarded_at", null)
        .select("user_id");
      check(error, "start onboarding");
      return (data ?? []).length > 0;
    },

    async releaseOnboarding() {
      const { error } = await supabase.from("tutor_profile").update({ onboarded_at: null }).eq("user_id", userId);
      check(error, "reset onboarding");
    },

    async completeOnboarding(priorities) {
      await upsertProfile({ priorities });
    },

    withBudget: (action, fn) => withAiBudget(supabase, { action }, fn),
  };
}

export async function listThread(supabase: SupabaseClient, query: ThreadQuery, scope: TutorScope = MASTER_SCOPE): Promise<ThreadResponse> {
  const limit = Math.min(query.limit ?? 50, 50);
  let q = supabase.from("tutor_messages").select(MESSAGE_COLS).order("created_at", { ascending: false }).limit(limit + 1);
  if (query.before) q = q.lt("created_at", query.before);
  const { data, error } = await scopeThread(q, scope);
  check(error, "load the conversation");
  const rows = ((data ?? []) as Row[]).map(asMessage);
  const hasMore = rows.length > limit;
  return { messages: rows.slice(0, limit).reverse(), has_more: hasMore };
}
