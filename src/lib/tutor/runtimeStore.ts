import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAiBudget } from "../aiBudget";
import { isMissingColumn, isMissingRelation } from "../db";
import { normalizeResume, emptyResume } from "../resume";
import type { Fact, Resume } from "../types";
import type { CreateExperience, TutorActionResult } from "./actions";
import type { ThreadQuery, ThreadResponse } from "./api-contract";
import { embedText } from "./embed";
import { saveTutorFact } from "./memory";
import { supabaseMemoryStore } from "./memoryStore";
import { TutorSchemaMissingError, type NewMessage, type TutorContextData, type TutorDeps } from "./runtime";
import type { Experience, TutorMessage, TutorPriorities, TutorProfile, TutorSettings } from "./types";

/**
 * The Supabase side of the tutor's runtime (migration 0012). Every query runs as the signed-in student under RLS;
 * `userId` is written on inserts so the row's owner is explicit. A missing table or column is reported as
 * TutorSchemaMissingError (the routes answer 503 with the migration to run).
 */

const FACT_COLS = "id, text, source, active, resume_id, bullet_id, entry_id, experience_id, message_id, created_at, updated_at";
const EXPERIENCE_COLS = "id, kind, title, org, dates, location, entry_id, created_at, updated_at";
const MESSAGE_COLS = "id, role, content, actions, created_at";
const PROFILE_COLS = "summary, goals, avoid, skills, settings, priorities, data_consent, onboarded_at, day_summary";
const CONTENT_CAP = 20000;
/** Recent messages read for the context (the last 20 are used). */
const HISTORY_FETCH = 20;

type Row = Record<string, unknown>;

/** Throws TutorSchemaMissingError for a missing table/column; any other error is a plain Error. */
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

/** Midnight UTC today, as an ISO string (the day boundary for "today's" turn count and summary). */
const startOfUtcDay = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

/** The tutor's dependencies for one signed-in student. */
export function createSupabaseTutorDeps(supabase: SupabaseClient, userId: string): TutorDeps {
  const profileRow = async () => {
    const { data, error } = await supabase.from("tutor_profile").select(PROFILE_COLS).maybeSingle();
    check(error, "load your tutor profile");
    return data as Row | null;
  };
  const upsertProfile = async (patch: Row) => {
    const { error } = await supabase.from("tutor_profile").upsert({ user_id: userId, ...patch }, { onConflict: "user_id" });
    check(error, "save your tutor profile");
  };

  return {
    async loadContext(): Promise<TutorContextData> {
      const [p, exps, facts, master, hist, todayCount] = await Promise.all([
        profileRow(),
        supabase.from("experiences").select(EXPERIENCE_COLS).order("created_at", { ascending: true }),
        supabase.from("facts").select(FACT_COLS).order("created_at", { ascending: true }),
        supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
        supabase.from("tutor_messages").select(MESSAGE_COLS).order("created_at", { ascending: false }).limit(HISTORY_FETCH),
        supabase
          .from("tutor_messages")
          .select("id", { count: "exact", head: true })
          .eq("role", "user")
          .gte("created_at", startOfUtcDay()),
      ]);
      check(exps.error, "load your experiences");
      check(facts.error, "load your facts");
      check(hist.error, "load the conversation");
      check(todayCount.error, "count today's messages");
      check(master.error, "load your resume");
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
        daySummary: p ? ((p.day_summary as string) ?? "") : "",
        todayUserTurns: todayCount.count ?? 0,
        experiences: (exps.data ?? []) as Experience[],
        facts: (facts.data ?? []) as Fact[],
        master: resume,
        history: ((hist.data ?? []) as Row[]).map(asMessage).reverse(),
      };
    },

    async saveMessage(m: NewMessage): Promise<TutorMessage> {
      const { data, error } = await supabase
        .from("tutor_messages")
        .insert({ user_id: userId, role: m.role, content: m.content.slice(0, CONTENT_CAP), actions: m.actions })
        .select(MESSAGE_COLS)
        .single();
      check(error, "save the message");
      return asMessage(data as Row);
    },

    async findOpener(): Promise<TutorMessage | null> {
      const { data, error } = await supabase
        .from("tutor_messages")
        .select(MESSAGE_COLS)
        .eq("role", "assistant")
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      check(error, "load the opener");
      return data ? asMessage(data as Row) : null;
    },

    async saveFact(input, embed) {
      // The memory layer's rule: ownership of experience and message, exact then embedding dedupe, then the insert.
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

    async setSettings(settings) {
      const current = await profileRow();
      await upsertProfile({ settings: { ...((current?.settings as TutorSettings) ?? {}), ...settings } });
    },

    async setDaySummary(summary) {
      await upsertProfile({ day_summary: summary, day_summary_at: new Date().toISOString().slice(0, 10) });
    },

    async claimOnboarding() {
      // The row may not exist yet; create it without touching anything else, then set onboarded_at only where null.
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

/** GET /api/tutor/thread: up to `limit` messages before `before` (newest page first), returned oldest to newest. */
export async function listThread(supabase: SupabaseClient, query: ThreadQuery): Promise<ThreadResponse> {
  const limit = Math.min(query.limit ?? 50, 50);
  let q = supabase.from("tutor_messages").select(MESSAGE_COLS).order("created_at", { ascending: false }).limit(limit + 1);
  if (query.before) q = q.lt("created_at", query.before);
  const { data, error } = await q;
  check(error, "load the conversation");
  const rows = ((data ?? []) as Row[]).map(asMessage);
  const hasMore = rows.length > limit;
  return { messages: rows.slice(0, limit).reverse(), has_more: hasMore };
}
