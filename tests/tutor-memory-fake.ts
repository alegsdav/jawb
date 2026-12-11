import type { Fact, FactSource } from "@/lib/types";
import type { Experience, ExperienceKind, SavedBullet } from "@/lib/tutor/types";
import type { FactUpdate, MemoryStore, NewExperience, NewMemoryFact, ProfileRow, ProfileUpdate } from "@/lib/tutor/memoryStore";

type Owned<T> = T & { user_id: string };

export type FakeState = {
  experiences: Owned<Experience>[];
  bullets: Owned<SavedBullet>[];
  facts: Owned<Fact>[];
  embeddings: Map<string, number[]>;
  experienceEmbeddings: Map<string, number[]>;
  messages: { id: string; user_id: string }[];
  profiles: Owned<ProfileRow>[];
};

let seq = 0;
export const newUuid = () => `00000000-0000-4000-8000-${(++seq).toString(16).padStart(12, "0")}`;

export const CREATED = "2026-11-12T17:40:00.000Z";

let tick = 0;
const nextUpdatedAt = () => new Date(Date.parse(CREATED) + ++tick * 1000).toISOString();

const dbError = (code: string, message: string) => Object.assign(new Error(message), { code });

export function fakeMemoryStore() {
  const state: FakeState = {
    experiences: [], bullets: [], facts: [], embeddings: new Map(), experienceEmbeddings: new Map(), messages: [], profiles: [],
  };
  const mine = <T extends { user_id: string }>(rows: T[], userId: string) => rows.filter((r) => r.user_id === userId);

  const store: MemoryStore = {
    async ensureProfile(userId) {
      if (state.profiles.some((p) => p.user_id === userId)) return;
      state.profiles.push({
        user_id: userId, summary: "", goals: [], avoid: [], skills: [], settings: {}, priorities: {},
        day_summary: "", day_summary_at: null, data_consent: false, onboarded_at: null, updated_at: nextUpdatedAt(),
      });
    },
    async getProfile(userId) {
      return mine(state.profiles, userId)[0] ?? null;
    },
    async updateProfile(userId, patch: ProfileUpdate, ifUpdatedAt?: string) {
      const row = mine(state.profiles, userId)[0];
      if (!row) return false;
      if (ifUpdatedAt !== undefined && row.updated_at !== ifUpdatedAt) return false;
      Object.assign(row, patch, { updated_at: nextUpdatedAt() });
      return true;
    },
    async deleteProfile(userId) {
      state.profiles = state.profiles.filter((p) => p.user_id !== userId);
    },

    async listExperiences(userId) {
      return mine(state.experiences, userId).map(strip);
    },
    async getExperience(userId, id) {
      const e = state.experiences.find((x) => x.user_id === userId && x.id === id);
      return e ? strip(e) : null;
    },
    async findExperienceByEntry(userId, entryId) {
      const e = state.experiences.find((x) => x.user_id === userId && x.entry_id === entryId);
      return e ? strip(e) : null;
    },
    async insertExperience(userId, row: NewExperience) {
      if (row.entry_id && state.experiences.some((x) => x.user_id === userId && x.entry_id === row.entry_id)) {
        throw dbError("23505", "duplicate key value violates unique constraint experiences_entry_uniq");
      }
      const e: Owned<Experience> = { ...row, id: newUuid(), created_at: CREATED, updated_at: CREATED, user_id: userId };
      state.experiences.push(e);
      return strip(e);
    },
    async updateExperience(userId, id, patch) {
      const e = state.experiences.find((x) => x.user_id === userId && x.id === id);
      if (!e) throw dbError("PGRST116", "no rows");
      Object.assign(e, patch);
      return strip(e);
    },
    async deleteExperience(userId, id) {
      state.experiences = state.experiences.filter((x) => !(x.user_id === userId && x.id === id));
      state.bullets = state.bullets.filter((b) => !(b.user_id === userId && b.experience_id === id));
      for (const f of state.facts) if (f.user_id === userId && f.experience_id === id) f.experience_id = null;
    },
    async listExperienceEmbeddings(userId) {
      const out = new Map<string, number[]>();
      for (const e of mine(state.experiences, userId)) {
        const v = state.experienceEmbeddings.get(e.id);
        if (v) out.set(e.id, v);
      }
      return out;
    },
    async setExperienceEmbedding(userId, id, vector) {
      if (state.experiences.some((e) => e.user_id === userId && e.id === id)) state.experienceEmbeddings.set(id, vector);
    },
    async deleteAllExperiences(userId) {
      const ids = mine(state.experiences, userId).map((e) => e.id);
      for (const id of ids) await store.deleteExperience(userId, id);
    },

    async listBullets(userId) {
      return mine(state.bullets, userId).map(strip);
    },
    async getBullet(userId, id) {
      const b = state.bullets.find((x) => x.user_id === userId && x.id === id);
      return b ? strip(b) : null;
    },
    async insertBullet(userId, experienceId, text) {
      const b: Owned<SavedBullet> = { id: newUuid(), experience_id: experienceId, text, created_at: CREATED, user_id: userId };
      state.bullets.push(b);
      return strip(b);
    },
    async updateBullet(userId, id, text) {
      const b = state.bullets.find((x) => x.user_id === userId && x.id === id);
      if (!b) throw new Error("no rows");
      b.text = text;
      return strip(b);
    },
    async deleteBullet(userId, id) {
      state.bullets = state.bullets.filter((b) => !(b.user_id === userId && b.id === id));
    },
    async deleteAllBullets(userId) {
      state.bullets = state.bullets.filter((b) => b.user_id !== userId);
    },

    async listFacts(userId) {
      return mine(state.facts, userId).map(strip);
    },
    async getFact(userId, id) {
      const f = state.facts.find((x) => x.user_id === userId && x.id === id);
      return f ? strip(f) : null;
    },
    async insertFact(userId, row: NewMemoryFact) {
      const [f] = await store.insertFacts(userId, [row]);
      return f;
    },
    async insertFacts(userId, rows: NewMemoryFact[]) {
      const added = rows.map((row) => ({
        row,
        fact: {
          id: newUuid(), user_id: userId, text: row.text, source: row.source, source_label: row.source_label ?? null, active: row.active,
          resume_id: null, bullet_id: null, entry_id: row.entry_id, experience_id: row.experience_id,
          message_id: row.message_id, created_at: CREATED, updated_at: CREATED,
        } as Owned<Fact>,
      }));
      for (const { row, fact } of added) {
        state.facts.push(fact);
        if (row.embedding) state.embeddings.set(fact.id, row.embedding);
      }
      return added.map(({ fact }) => strip(fact));
    },
    async updateFact(userId, id, patch: FactUpdate) {
      const f = state.facts.find((x) => x.user_id === userId && x.id === id);
      if (!f) return;
      const { embedding, ...columns } = patch;
      Object.assign(f, columns);
      if (embedding === null) state.embeddings.delete(id);
    },
    async deleteFact(userId, id) {
      state.facts = state.facts.filter((f) => !(f.user_id === userId && f.id === id));
      state.embeddings.delete(id);
    },
    async listFactEmbeddings(userId) {
      const out = new Map<string, number[]>();
      for (const f of mine(state.facts, userId)) {
        const v = state.embeddings.get(f.id);
        if (v) out.set(f.id, v);
      }
      return out;
    },
    async deleteTutorFacts(userId) {
      const doomed = new Set(mine(state.facts, userId).filter((f) => f.source === "tutor").map((f) => f.id));
      state.facts = state.facts.filter((f) => !doomed.has(f.id));
      for (const id of doomed) state.embeddings.delete(id);
    },

    async messageBelongsTo(userId, id) {
      return state.messages.some((m) => m.user_id === userId && m.id === id);
    },
    async deleteAllMessages(userId) {
      const gone = new Set(state.messages.filter((m) => m.user_id === userId).map((m) => m.id));
      state.messages = state.messages.filter((m) => m.user_id !== userId);
      for (const f of state.facts) if (gone.has(f.message_id ?? "")) f.message_id = null;
    },
  };

  return { store, state };
}

function strip<T extends { user_id: string }>(row: T): Omit<T, "user_id"> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => k !== "user_id")) as Omit<T, "user_id">;
}

export function seedFact(
  state: FakeState,
  userId: string,
  over: Partial<Fact> & { text: string; source: FactSource; embedding?: number[] },
): Fact {
  const { embedding, ...rest } = over;
  const f: Owned<Fact> = {
    id: newUuid(), user_id: userId, active: !/\[[^\]\n]+\]/.test(rest.text), resume_id: null, bullet_id: null,
    entry_id: null, experience_id: null, source_label: null, message_id: null, created_at: CREATED, updated_at: CREATED, ...rest,
  };
  state.facts.push(f);
  if (embedding) state.embeddings.set(f.id, embedding);
  return strip(f);
}

export function seedExperience(state: FakeState, userId: string, over: Partial<Experience> & { kind?: ExperienceKind; title: string }): Experience {
  const e: Owned<Experience> = {
    id: newUuid(), user_id: userId, kind: "work", org: null, dates: null, location: null, entry_id: null,
    created_at: CREATED, updated_at: CREATED, ...over,
  };
  state.experiences.push(e);
  return strip(e) as Experience;
}

export function seedMessage(state: FakeState, userId: string): string {
  const id = newUuid();
  state.messages.push({ id, user_id: userId });
  return id;
}

export const seedBullet = (state: FakeState, userId: string, experienceId: string, text: string): SavedBullet => {
  const b: Owned<SavedBullet> = { id: newUuid(), user_id: userId, experience_id: experienceId, text, created_at: CREATED };
  state.bullets.push(b);
  return strip(b);
};
