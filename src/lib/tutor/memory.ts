/**
 * The tutor's memory logic (spec §4.4, §5 A, §9): read the whole memory, apply one MemoryPatch, delete all of it,
 * undo a fact, save a fact the tutor learned (with de-duplication). Everything goes through a MemoryStore, so the
 * tests run on a fake. Every id that comes from the client or the model is checked against the student's own rows
 * (and entry ids against the master) before anything is written; a foreign or missing id is a 404.
 */
import { factIsActive } from "../facts";
import { isMissingColumn, isMissingRelation, isUniqueViolation } from "../db";
import type { Fact, Resume } from "../types";
import { masterEntryIds } from "./backfill";
import { normalizeForDedupe } from "./dedupeText";
import { clampPriorityList } from "./priorities";
import type { MemoryPatch } from "./api-contract";
import { parseVector, type FactUpdate, type MemoryStore, type NewExperience, type ProfileRow } from "./memoryStore";
import type { Experience, Memory, SavedBullet, TutorPriorities, TutorProfile } from "./types";

/** Today's note is stored at most this long (the schema's limit, api-contract.ts). */
const DAY_SUMMARY_MAX = 1000;

/** Cosine similarity at or above which a new fact duplicates an existing one (spec §5 A). */
export const DUPLICATE_COSINE = 0.92;

export const MIGRATION_0012_MESSAGE = "Run supabase/migrations/0012_tutor.sql first.";

/** An error with the HTTP status the route should send (400 bad input, 404 not the student's, 409 conflict). */
export class MemoryError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "MemoryError";
    this.status = status;
  }
}

const notFound = (what: string) => new MemoryError(404, `That ${what} isn't in your memory.`);
/** Refusal for an experience that mirrors a master entry (see backfill.ts). */
const onResume = (fix: string) => new MemoryError(409, `It's on your resume, so ${fix}.`);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

/**
 * Maps an error to the response a route sends: a MemoryError as is, a missing 0012 table or column as 503 with the
 * migration hint, a unique violation as 409. Anything else is null (the route reports it as a server error).
 */
export function memoryFailure(e: unknown): { status: number; error: string } | null {
  if (e instanceof MemoryError) return { status: e.status, error: e.message };
  const dbErr = (e ?? {}) as { code?: string; message?: string };
  if (isMissingRelation(dbErr) || isMissingColumn(dbErr)) return { status: 503, error: MIGRATION_0012_MESSAGE };
  if (isUniqueViolation(dbErr)) return { status: 409, error: "That entry already has an experience." };
  return null;
}

// ---------- profile ----------

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function toPriorities(v: unknown): TutorPriorities {
  const p = isObject(v) ? v : {};
  // Clamped like the writers and the PATCH schema, so a long stored item reads back as a value the API accepts.
  const out: TutorPriorities = {
    strengths: clampPriorityList(p.strengths),
    gaps: clampPriorityList(p.gaps),
    weakest_bullet_ids: strings(p.weakest_bullet_ids),
  };
  if (typeof p.opener_strength === "string") out.opener_strength = p.opener_strength;
  return out;
}

/** The app's view of a profile row. A missing row reads as the defaults. */
export function toProfile(row: ProfileRow | null): TutorProfile {
  return {
    summary: row?.summary ?? "",
    goals: strings(row?.goals),
    avoid: strings(row?.avoid),
    skills: strings(row?.skills),
    settings: isObject(row?.settings) ? row.settings : {},
    priorities: toPriorities(row?.priorities),
    data_consent: row?.data_consent ?? false,
    onboarded_at: row?.onboarded_at ?? null,
  };
}

/** The profile, created with defaults on first read. */
export async function loadProfile(store: MemoryStore, userId: string): Promise<TutorProfile> {
  return toProfile(await ensureProfileRow(store, userId));
}

async function ensureProfileRow(store: MemoryStore, userId: string): Promise<ProfileRow | null> {
  const row = await store.getProfile(userId);
  if (row) return row;
  await store.ensureProfile(userId);
  return store.getProfile(userId);
}

// ---------- read ----------

/**
 * The whole memory: profile, experiences, facts (resume and tutor facts), saved bullets. Every fact is returned. Which
 * facts copy a bullet on the resume is decided where About Me is built, against the live master (aboutMeTree.ts).
 */
export async function loadMemory(store: MemoryStore, userId: string): Promise<Memory> {
  const [row, experiences, facts, saved_bullets] = await Promise.all([
    ensureProfileRow(store, userId),
    store.listExperiences(userId),
    store.listFacts(userId),
    store.listBullets(userId),
  ]);
  return { profile: toProfile(row), experiences, facts, saved_bullets, day_summary: row?.day_summary ?? "" };
}

/** Re-exported for the tests and the server's de-duplication; the definition is in dedupeText.ts. */
export { normalizeForDedupe };

// ---------- patch ----------

/** What a patch created or changed, so the caller can show it (e.g. the tutor's "Remembered" chip). */
/**
 * `created_bullet_ids`: the saved bullets this change created (a text that was already saved under the experience is
 * reused, not created). The client records them so the Undo of the change removes only its own copies.
 */
export type PatchResult = { experience?: Experience; fact?: Fact; bullet?: SavedBullet; created_bullet_ids?: string[] };

async function ownedExperience(store: MemoryStore, userId: string, id: string): Promise<Experience> {
  if (!isUuid(id)) throw notFound("experience");
  const e = await store.getExperience(userId, id);
  if (!e) throw notFound("experience");
  return e;
}

async function ownedFact(store: MemoryStore, userId: string, id: string): Promise<Fact> {
  if (!isUuid(id)) throw notFound("fact");
  const f = await store.getFact(userId, id);
  if (!f) throw notFound("fact");
  return f;
}

/**
 * Applies one change. `master` is the student's current master resume (null when there is none): an entry id
 * must be on it. Throws MemoryError for a bad or foreign id.
 */
export async function applyPatch(store: MemoryStore, userId: string, patch: MemoryPatch, master: Resume | null): Promise<PatchResult> {
  switch (patch.op) {
    case "profile": {
      const row = await ensureProfileRow(store, userId);
      const update: Parameters<MemoryStore["updateProfile"]>[1] = {};
      if (patch.summary !== undefined) update.summary = patch.summary;
      if (patch.goals !== undefined) update.goals = patch.goals;
      if (patch.avoid !== undefined) update.avoid = patch.avoid;
      if (patch.skills !== undefined) update.skills = patch.skills;
      if (patch.settings !== undefined) update.settings = patch.settings;
      if (patch.data_consent !== undefined) update.data_consent = patch.data_consent;
      if (patch.priorities !== undefined) {
        // Only the lists sent change; the bullet ids the review kept stay as they are.
        const current = toPriorities(row?.priorities);
        update.priorities = {
          ...current,
          ...(patch.priorities.strengths !== undefined ? { strengths: patch.priorities.strengths } : {}),
          ...(patch.priorities.gaps !== undefined ? { gaps: patch.priorities.gaps } : {}),
        };
      }
      if (patch.day_summary !== undefined) {
        const text = patch.day_summary.trim().slice(0, DAY_SUMMARY_MAX);
        update.day_summary = text;
        update.day_summary_at = text ? new Date().toISOString().slice(0, 10) : null;
      }
      if (Object.keys(update).length) await store.updateProfile(userId, update);
      return {};
    }

    case "experience.upsert": {
      const e = patch.experience;
      if (typeof e.entry_id === "string" && !masterEntryIds(master).has(e.entry_id)) {
        throw new MemoryError(404, "That entry isn't on your resume.");
      }
      if (e.id) {
        const current = await ownedExperience(store, userId, e.id);
        // A mirrored experience keeps its master entry: changing or clearing it here would fork it from the resume.
        if (current.entry_id && e.entry_id !== undefined && e.entry_id !== current.entry_id) throw onResume("its entry can't be changed here");
        if (typeof e.entry_id === "string") {
          const other = await store.findExperienceByEntry(userId, e.entry_id);
          if (other && other.id !== current.id) throw new MemoryError(409, "That entry already has an experience.");
        }
        const change: Partial<NewExperience> = { kind: e.kind, title: e.title };
        if (e.org !== undefined) change.org = e.org;
        if (e.dates !== undefined) change.dates = e.dates;
        if (e.location !== undefined) change.location = e.location;
        if (e.entry_id !== undefined) change.entry_id = e.entry_id;
        return { experience: await store.updateExperience(userId, e.id, change) };
      }
      const entryId = e.entry_id ?? null;
      if (entryId && (await store.findExperienceByEntry(userId, entryId))) {
        throw new MemoryError(409, "That entry already has an experience.");
      }
      const experience = await store.insertExperience(userId, {
        kind: e.kind,
        title: e.title,
        org: e.org ?? null,
        dates: e.dates ?? null,
        location: e.location ?? null,
        entry_id: entryId,
      });
      return { experience };
    }

    case "experience.delete": {
      const current = await ownedExperience(store, userId, patch.id);
      if (current.entry_id) throw new MemoryError(409, "It's on your resume — remove it from your resume first, then delete it here.");
      await store.deleteExperience(userId, patch.id);
      return {};
    }

    case "fact.upsert": {
      const f = patch.fact;
      const text = f.text.trim();
      if (!text) throw new MemoryError(400, "Write something first.");
      const experience = typeof f.experience_id === "string" ? await ownedExperience(store, userId, f.experience_id) : null;
      if (f.id) {
        const current = await ownedFact(store, userId, f.id);
        await setFactText(store, userId, current, text);
        if (f.experience_id !== undefined) {
          // A fact from the resume keeps its master entry; only its experience changes.
          await store.updateFact(userId, current.id, current.resume_id
            ? { experience_id: experience?.id ?? null }
            : { experience_id: experience?.id ?? null, entry_id: experience?.entry_id ?? null });
        }
        return { fact: await ownedFact(store, userId, current.id) };
      }
      const fact = await store.insertFact(userId, {
        text,
        source: "manual",
        active: factIsActive(text),
        experience_id: experience?.id ?? null,
        entry_id: experience?.entry_id ?? null,
        message_id: null,
      });
      return { fact };
    }

    case "fact.delete": {
      await ownedFact(store, userId, patch.id);
      await store.deleteFact(userId, patch.id);
      return {};
    }

    case "bullet.save": {
      await ownedExperience(store, userId, patch.experience_id);
      const text = patch.text.trim();
      if (!text) throw new MemoryError(400, "Write something first.");
      return { bullet: await store.insertBullet(userId, patch.experience_id, text) };
    }

    case "bullet.delete": {
      if (!isUuid(patch.id)) throw notFound("saved bullet");
      const bullet = await store.getBullet(userId, patch.id);
      if (!bullet) throw notFound("saved bullet");
      await store.deleteBullet(userId, patch.id);
      return {};
    }
    // ---- v2.5 membership: the library side of a change made on the resume (the document change is client-side). ----

    case "experience.toResume": {
      const current = await ownedExperience(store, userId, patch.id);
      requireOnMaster(patch.entry_id, master);
      if (current.entry_id === patch.entry_id) return { experience: current };
      if (current.entry_id) throw new MemoryError(409, "That experience is already on your resume.");
      const other = await store.findExperienceByEntry(userId, patch.entry_id);
      if (other) throw new MemoryError(409, "That entry already has an experience.");
      return { experience: await store.updateExperience(userId, current.id, { entry_id: patch.entry_id }) };
    }

    case "experience.offResume": {
      const current = await ownedExperience(store, userId, patch.id);
      // Kept in About Me: only the link goes. Its removed bullets become saved bullets (once each, by text).
      const experience = current.entry_id ? await store.updateExperience(userId, current.id, { entry_id: null }) : current;
      const { created } = await saveBulletsOnce(store, userId, current.id, patch.bullets ?? []);
      return { experience, created_bullet_ids: created };
    }

    case "bullet.toResume": {
      if (!isUuid(patch.saved_bullet_id)) throw notFound("saved bullet");
      const bullet = await store.getBullet(userId, patch.saved_bullet_id);
      if (!bullet) throw notFound("saved bullet");
      requireOnMaster(patch.entry_id, master);
      // The bullet now lives on the resume, so it leaves About Me's saved bullets.
      await store.deleteBullet(userId, bullet.id);
      return {};
    }

    case "bullet.offResume": {
      const experience = await ownedExperience(store, userId, patch.experience_id);
      const { saved, created } = await saveBulletsOnce(store, userId, experience.id, [patch.text]);
      const [bullet] = saved;
      if (!bullet) throw new MemoryError(400, "Write something first.");
      return { bullet, created_bullet_ids: created };
    }

    case "bullet.unsave": {
      // By id: the copy the Undo of bullet.offResume created. Already gone (an Undo sent twice) is not an error.
      if (patch.id !== undefined) {
        if (!isUuid(patch.id)) throw notFound("saved bullet");
        const bullet = await store.getBullet(userId, patch.id);
        if (bullet) await store.deleteBullet(userId, bullet.id);
        return {};
      }
      // The text form (older clients): every copy of the text under the experience goes.
      if (!patch.experience_id || patch.text === undefined) throw new MemoryError(400, "That change isn't valid.");
      const experience = await ownedExperience(store, userId, patch.experience_id);
      const key = normalizeForDedupe(patch.text);
      if (!key) return {};
      // The inverse of bullet.offResume: the copies saved under this text (the same match saveBulletsOnce uses) go.
      const copies = (await store.listBullets(userId)).filter(
        (b) => b.experience_id === experience.id && normalizeForDedupe(b.text) === key,
      );
      for (const b of copies) await store.deleteBullet(userId, b.id);
      return {};
    }
  }
}

/** A master entry id the change refers to. The client saves the resume first, so an entry not on it yet is a retry (409). */
function requireOnMaster(entryId: string, master: Resume | null): void {
  if (!masterEntryIds(master).has(entryId)) {
    throw new MemoryError(409, "That entry isn't on your saved resume yet. Save the resume, then try again.");
  }
}

/**
 * Saves each text as a saved bullet of the experience, unless one with the same text (normalized) is already saved
 * there. Returns the saved bullets for the texts, in order (an existing one when it was a duplicate). Empty texts are
 * skipped, so a retried or undone change never saves a bullet twice.
 */
async function saveBulletsOnce(
  store: MemoryStore, userId: string, experienceId: string, texts: string[],
): Promise<{ saved: SavedBullet[]; created: string[] }> {
  const known = (await store.listBullets(userId)).filter((b) => b.experience_id === experienceId);
  const saved: SavedBullet[] = [];
  const created: string[] = [];
  for (const raw of texts) {
    const text = raw.trim();
    if (!text) continue;
    const key = normalizeForDedupe(text);
    const existing = known.find((b) => normalizeForDedupe(b.text) === key);
    if (existing) {
      saved.push(existing);
      continue;
    }
    const bullet = await store.insertBullet(userId, experienceId, text);
    known.push(bullet);
    saved.push(bullet);
    created.push(bullet.id);
  }
  return { saved, created };
}

/**
 * Changes a fact's text. A fact that mirrors a bullet on the resume is changed by editing the resume, not here.
 * Writes the active flag (a [placeholder] makes it a draft).
 */
async function setFactText(store: MemoryStore, userId: string, current: Fact, text: string): Promise<void> {
  if (text === current.text) return;
  if (current.bullet_id) throw new MemoryError(400, "This fact comes from a bullet on your resume. Edit the bullet there.");
  // The embedding is cleared in the same write: dedupe must never compare against the old text's vector.
  await store.updateFact(userId, current.id, { text, active: factIsActive(text), embedding: null });
}

/**
 * Corrects one fact in place (the tutor's update_fact). Returns the fact and the text it had, for the
 * "Updated: 4 → 6 · undo" chip. Any fact of the student's may be corrected; one that mirrors a resume bullet may not.
 */
export async function updateFactText(
  store: MemoryStore,
  userId: string,
  factId: string,
  text: string,
): Promise<{ fact: Fact; previous_text: string }> {
  const next = text.trim();
  if (!next) throw new MemoryError(400, "Write something first.");
  const current = await ownedFact(store, userId, factId);
  await setFactText(store, userId, current, next);
  return { fact: await ownedFact(store, userId, factId), previous_text: current.text };
}

// ---------- delete all ----------

/**
 * Deletes the tutor's memory: experiences (and their saved bullets), tutor facts, the chat, the profile. Keeps the
 * resume and the student's other facts (those lose their experience link, as the database does).
 */
export async function deleteAllMemory(store: MemoryStore, userId: string): Promise<void> {
  await store.deleteTutorFacts(userId);
  await store.deleteAllMessages(userId);
  await store.deleteAllBullets(userId);
  await store.deleteAllExperiences(userId);
  await store.deleteProfile(userId);
}

// ---------- undo ----------

/**
 * Undoes a tutor change to one fact. Without previousText, deletes the fact (a just-saved fact). With it, restores
 * that text (a correction). Only facts the tutor saved can be undone this way; anything else is refused (400).
 */
/**
 * How long after saving a fact the chat's "Don't save" may delete it. The button shows for 30s (UNDO_LINGER_MS in
 * useTutor.ts); the extra 15s covers a slow network between the click and this check.
 */
export const UNDO_WINDOW_MS = 45 * 1000;

export async function undoFact(store: MemoryStore, userId: string, factId: string, previousText?: string): Promise<void> {
  const fact = await ownedFact(store, userId, factId);
  if (fact.source !== "tutor") throw new MemoryError(400, "Only facts the tutor saved can be undone here.");
  if (previousText === undefined) {
    // Undo is a just-now action (the chat's "Don't save"). An older fact is deleted from About Me instead, so a stale or
    // mistaken undo (e.g. one aimed at a de-duplicated fact) can never remove something the student saved long ago.
    if (Date.now() - Date.parse(fact.created_at) > UNDO_WINDOW_MS) {
      throw new MemoryError(400, "It's too late to undo that here. Delete it in About Me instead.");
    }
    await store.deleteFact(userId, fact.id);
    return;
  }
  const text = previousText.trim();
  if (!text) throw new MemoryError(400, "Write something first.");
  await store.updateFact(userId, fact.id, { text, active: factIsActive(text), embedding: null } satisfies FactUpdate);
}

// ---------- de-duplication ----------

export function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * The id of the existing fact that `text` duplicates, or null. An exact match (normalized) wins; otherwise the most
 * similar candidate with cosine >= DUPLICATE_COSINE, when `embed` and the candidates' vectors are given. The embedding
 * function is injected (no network in tests). A failing embedding is treated as "no vector" (exact match only).
 */
export async function dedupeFact(
  text: string,
  candidates: Fact[],
  embed?: (text: string) => Promise<number[]>,
  candidateVectors?: Map<string, number[]>,
): Promise<string | null> {
  const key = normalizeForDedupe(text);
  const exact = candidates.find((c) => normalizeForDedupe(c.text) === key);
  if (exact) return exact.id;
  if (!embed || !candidateVectors || candidateVectors.size === 0) return null;
  let vector: number[];
  try {
    vector = await embed(text);
  } catch {
    return null;
  }
  let best: { id: string; sim: number } | null = null;
  for (const c of candidates) {
    const v = candidateVectors.get(c.id);
    if (!v) continue;
    const sim = cosine(vector, v);
    if (sim >= DUPLICATE_COSINE && (!best || sim > best.sim)) best = { id: c.id, sim };
  }
  return best?.id ?? null;
}

// ---------- facts the tutor learns ----------

export type SaveTutorFactInput = {
  text: string;
  /** The student's experience the fact belongs to (checked against the student's rows). */
  experience_id?: string | null;
  /** The student's user message this fact came from (set by the server, never by the model). */
  message_id: string;
};

/**
 * Saves a fact the tutor learned from the student's own message. Returns the existing fact when it duplicates one
 * (`duplicate: true`, nothing written). The embedding is stored with a new fact when `embed` is given.
 */
export async function saveTutorFact(
  store: MemoryStore,
  userId: string,
  input: SaveTutorFactInput,
  embed?: (text: string) => Promise<number[]>,
): Promise<{ fact: Fact; duplicate: boolean }> {
  const text = input.text.trim();
  if (!text) throw new MemoryError(400, "Write something first.");
  if (!isUuid(input.message_id) || !(await store.messageBelongsTo(userId, input.message_id))) throw notFound("message");
  const experience = typeof input.experience_id === "string" ? await ownedExperience(store, userId, input.experience_id) : null;

  // Every fact the student has is a candidate: resume, manual and tutor facts alike, active or draft.
  const candidates = await store.listFacts(userId);
  const vector = embed ? await embedOrNull(embed, text) : null;
  const vectors = vector ? await store.listFactEmbeddings(userId) : undefined;
  const dupId = await dedupeFact(text, candidates, vector ? async () => vector : undefined, vectors);
  if (dupId) {
    const existing = candidates.find((c) => c.id === dupId);
    if (existing) return { fact: existing, duplicate: true };
  }

  const fact = await store.insertFact(userId, {
    text,
    source: "tutor",
    active: factIsActive(text),
    experience_id: experience?.id ?? null,
    entry_id: experience?.entry_id ?? null,
    message_id: input.message_id,
    embedding: vector,
  });
  return { fact, duplicate: false };
}

async function embedOrNull(embed: (text: string) => Promise<number[]>, text: string): Promise<number[] | null> {
  try {
    const v = parseVector(await embed(text));
    return v && v.length ? v : null;
  } catch {
    return null;
  }
}
