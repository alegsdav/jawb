/**
 * Data access for the tutor's memory (migration 0012): experiences, saved bullets, the tutor profile, facts and
 * the chat messages. `MemoryStore` is the interface the memory logic (memory.ts, backfill.ts) and the tutor runtime
 * code against; `supabaseMemoryStore` is the implementation on a Supabase client. Every method takes the user id
 * and filters on it too (RLS already does; the filter is defense in depth). Errors are thrown with the Supabase
 * `code` and `message`, so isMissingRelation / isMissingColumn / isUniqueViolation work on them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { FACT_COLS } from "../factStore";
import { normalizeResume } from "../resume";
import type { Fact, FactSource, Resume } from "../types";
import type { Experience, ExperienceKind, SavedBullet } from "./types";

/** An experience to insert (id and timestamps are the database's). */
export type NewExperience = {
  kind: ExperienceKind;
  title: string;
  org: string | null;
  dates: string | null;
  location: string | null;
  entry_id: string | null;
};

/** The profile columns that can be written (jsonb columns as parsed values). */
export type ProfileRow = {
  user_id: string;
  summary: string;
  goals: unknown;
  avoid: unknown;
  skills: unknown;
  settings: unknown;
  priorities: unknown;
  day_summary: string;
  day_summary_at: string | null;
  data_consent: boolean;
  onboarded_at: string | null;
};

export type ProfileUpdate = Partial<
  Pick<ProfileRow, "summary" | "goals" | "avoid" | "skills" | "settings" | "data_consent" | "priorities" | "day_summary" | "day_summary_at">
>;

/** A fact the tutor (or About Me) inserts. */
export type NewMemoryFact = {
  text: string;
  source: FactSource;
  active: boolean;
  experience_id: string | null;
  entry_id: string | null;
  message_id: string | null;
  embedding?: number[] | null;
};

/** A fact change. `embedding: null` clears the vector; any change of text must send it (the old vector is stale). */
export type FactUpdate = Partial<Pick<Fact, "text" | "active" | "experience_id" | "entry_id">> & { embedding?: null };

export interface MemoryStore {
  // Profile. ensureProfile creates the row with defaults when it doesn't exist (create-on-read).
  ensureProfile(userId: string): Promise<void>;
  getProfile(userId: string): Promise<ProfileRow | null>;
  updateProfile(userId: string, patch: ProfileUpdate): Promise<void>;
  deleteProfile(userId: string): Promise<void>;

  // Experiences
  listExperiences(userId: string): Promise<Experience[]>;
  getExperience(userId: string, id: string): Promise<Experience | null>;
  findExperienceByEntry(userId: string, entryId: string): Promise<Experience | null>;
  insertExperience(userId: string, row: NewExperience): Promise<Experience>;
  updateExperience(userId: string, id: string, patch: Partial<NewExperience>): Promise<Experience>;
  /** Also deletes the experience's saved bullets (the database cascades; the fake store does the same). */
  deleteExperience(userId: string, id: string): Promise<void>;
  deleteAllExperiences(userId: string): Promise<void>;
  /** Experiences with an embedding, by experience id (parsed to numbers). */
  listExperienceEmbeddings(userId: string): Promise<Map<string, number[]>>;
  /** Stores an experience's embedding (computed lazily; see autolink.ts ensureExperienceVectors). */
  setExperienceEmbedding(userId: string, id: string, vector: number[]): Promise<void>;

  // Saved bullets ("for later")
  listBullets(userId: string): Promise<SavedBullet[]>;
  getBullet(userId: string, id: string): Promise<SavedBullet | null>;
  insertBullet(userId: string, experienceId: string, text: string): Promise<SavedBullet>;
  deleteBullet(userId: string, id: string): Promise<void>;
  deleteAllBullets(userId: string): Promise<void>;

  // Facts (all of the student's facts: resume facts and tutor facts)
  listFacts(userId: string): Promise<Fact[]>;
  getFact(userId: string, id: string): Promise<Fact | null>;
  insertFact(userId: string, row: NewMemoryFact): Promise<Fact>;
  updateFact(userId: string, id: string, patch: FactUpdate): Promise<void>;
  deleteFact(userId: string, id: string): Promise<void>;
  /** Facts with an embedding, by fact id (parsed to numbers). */
  listFactEmbeddings(userId: string): Promise<Map<string, number[]>>;
  deleteTutorFacts(userId: string): Promise<void>;

  // Chat messages
  messageBelongsTo(userId: string, id: string): Promise<boolean>;
  deleteAllMessages(userId: string): Promise<void>;
}

const fail = (error: { code?: string; message?: string }): never => {
  throw Object.assign(new Error(error.message ?? "Database error"), { code: error.code });
};

/** pgvector values come back as "[0.1,0.2,...]" text; accept arrays too. */
export function parseVector(v: unknown): number[] | null {
  if (Array.isArray(v)) return v.map(Number);
  if (typeof v !== "string") return null;
  const nums = v.replace(/^\[|\]$/g, "").split(",").map((x) => Number(x.trim()));
  return nums.length && nums.every((n) => Number.isFinite(n)) ? nums : null;
}

export function supabaseMemoryStore(supabase: SupabaseClient): MemoryStore {
  const t = (table: string) => supabase.from(table);

  return {
    async ensureProfile(userId) {
      const { error } = await t("tutor_profile").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
      if (error) fail(error);
    },
    async getProfile(userId) {
      const { data, error } = await t("tutor_profile").select("*").eq("user_id", userId).maybeSingle();
      if (error) fail(error);
      return (data as ProfileRow | null) ?? null;
    },
    async updateProfile(userId, patch) {
      const { error } = await t("tutor_profile").update(patch).eq("user_id", userId);
      if (error) fail(error);
    },
    async deleteProfile(userId) {
      const { error } = await t("tutor_profile").delete().eq("user_id", userId);
      if (error) fail(error);
    },

    async listExperiences(userId) {
      const { data, error } = await t("experiences").select("*").eq("user_id", userId).order("created_at", { ascending: true });
      if (error) fail(error);
      return (data ?? []) as Experience[];
    },
    async getExperience(userId, id) {
      const { data, error } = await t("experiences").select("*").eq("user_id", userId).eq("id", id).maybeSingle();
      if (error) fail(error);
      return (data as Experience | null) ?? null;
    },
    async findExperienceByEntry(userId, entryId) {
      const { data, error } = await t("experiences").select("*").eq("user_id", userId).eq("entry_id", entryId).maybeSingle();
      if (error) fail(error);
      return (data as Experience | null) ?? null;
    },
    async insertExperience(userId, row) {
      const { data, error } = await t("experiences").insert({ ...row, user_id: userId }).select("*").single();
      if (error) fail(error);
      return data as Experience;
    },
    async updateExperience(userId, id, patch) {
      const { data, error } = await t("experiences").update(patch).eq("user_id", userId).eq("id", id).select("*").single();
      if (error) fail(error);
      return data as Experience;
    },
    async deleteExperience(userId, id) {
      const { error } = await t("experiences").delete().eq("user_id", userId).eq("id", id);
      if (error) fail(error);
    },
    async deleteAllExperiences(userId) {
      const { error } = await t("experiences").delete().eq("user_id", userId);
      if (error) fail(error);
    },
    async listExperienceEmbeddings(userId) {
      const { data, error } = await t("experiences").select("id, embedding").eq("user_id", userId).not("embedding", "is", null);
      if (error) fail(error);
      const out = new Map<string, number[]>();
      for (const r of (data ?? []) as { id: string; embedding: unknown }[]) {
        const v = parseVector(r.embedding);
        if (v) out.set(r.id, v);
      }
      return out;
    },
    async setExperienceEmbedding(userId, id, vector) {
      const { error } = await t("experiences").update({ embedding: vector }).eq("user_id", userId).eq("id", id);
      if (error) fail(error);
    },

    async listBullets(userId) {
      const { data, error } = await t("experience_bullets").select("*").eq("user_id", userId).order("created_at", { ascending: true });
      if (error) fail(error);
      return (data ?? []) as SavedBullet[];
    },
    async getBullet(userId, id) {
      const { data, error } = await t("experience_bullets").select("*").eq("user_id", userId).eq("id", id).maybeSingle();
      if (error) fail(error);
      return (data as SavedBullet | null) ?? null;
    },
    async insertBullet(userId, experienceId, text) {
      const { data, error } = await t("experience_bullets")
        .insert({ user_id: userId, experience_id: experienceId, text })
        .select("*")
        .single();
      if (error) fail(error);
      return data as SavedBullet;
    },
    async deleteBullet(userId, id) {
      const { error } = await t("experience_bullets").delete().eq("user_id", userId).eq("id", id);
      if (error) fail(error);
    },
    async deleteAllBullets(userId) {
      const { error } = await t("experience_bullets").delete().eq("user_id", userId);
      if (error) fail(error);
    },

    async listFacts(userId) {
      const { data, error } = await t("facts").select(FACT_COLS).eq("user_id", userId).order("created_at", { ascending: true });
      if (error) fail(error);
      return (data ?? []) as Fact[];
    },
    async getFact(userId, id) {
      const { data, error } = await t("facts").select(FACT_COLS).eq("user_id", userId).eq("id", id).maybeSingle();
      if (error) fail(error);
      return (data as Fact | null) ?? null;
    },
    async insertFact(userId, row) {
      const { data, error } = await t("facts")
        .insert({
          user_id: userId,
          text: row.text,
          source: row.source,
          active: row.active,
          experience_id: row.experience_id,
          entry_id: row.entry_id,
          message_id: row.message_id,
          embedding: row.embedding ?? null,
        })
        .select(FACT_COLS)
        .single();
      if (error) fail(error);
      return data as Fact;
    },
    async updateFact(userId, id, patch) {
      const { error } = await t("facts").update(patch).eq("user_id", userId).eq("id", id);
      if (error) fail(error);
    },
    async deleteFact(userId, id) {
      const { error } = await t("facts").delete().eq("user_id", userId).eq("id", id);
      if (error) fail(error);
    },
    async listFactEmbeddings(userId) {
      const { data, error } = await t("facts").select("id, embedding").eq("user_id", userId).not("embedding", "is", null);
      if (error) fail(error);
      const out = new Map<string, number[]>();
      for (const r of (data ?? []) as { id: string; embedding: unknown }[]) {
        const v = parseVector(r.embedding);
        if (v) out.set(r.id, v);
      }
      return out;
    },
    async deleteTutorFacts(userId) {
      const { error } = await t("facts").delete().eq("user_id", userId).eq("source", "tutor");
      if (error) fail(error);
    },

    async messageBelongsTo(userId, id) {
      const { data, error } = await t("tutor_messages").select("id").eq("user_id", userId).eq("id", id).maybeSingle();
      if (error) fail(error);
      return !!data;
    },
    async deleteAllMessages(userId) {
      const { error } = await t("tutor_messages").delete().eq("user_id", userId);
      if (error) fail(error);
    },
  };
}

/** The student's master resume (normalized, with its sections derived), or null when there is none. */
export async function loadMasterResume(supabase: SupabaseClient): Promise<Resume | null> {
  const { data, error } = await supabase.from("resumes").select("content").eq("is_master", true).maybeSingle();
  if (error) fail(error);
  return data ? normalizeResume((data as { content: unknown }).content) : null;
}
