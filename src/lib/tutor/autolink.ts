/**
 * Auto-linking of facts to experiences (spec §1.4). A fact saved without an experience is compared, by embedding,
 * with the student's experiences: a high match links it silently, a medium match asks the student which experience
 * it belongs to, and anything lower stays unlinked. Everything here is pure except `ensureExperienceVectors`, which
 * takes its embedder and store as arguments, so tests run without a network or a database.
 */
import type { Fact, Resume } from "../types";
import { cosine } from "./memory";
import { isRejectedSave } from "./honesty";
import type { Experience, TutorMessage } from "./types";

/** At most this many experiences are offered as chips for one fact. */
export const ASK_MAX_CANDIDATES = 3;
/** At most this many experiences get an embedding in one request (the rest wait for a later request). */
export const ENSURE_EMBED_LIMIT = 10;
/** Longest summary text sent to the embedder for one experience. */
const SUMMARY_MAX_CHARS = 1500;
/** Two cosines closer than this are a tie: the tutor asks rather than picking one silently. */
const TIE_EPSILON = 1e-9;

export type ExperienceVector = { id: string; title: string; vec: number[] };
export type LinkCandidate = { experience_id: string; title: string };
export type LinkDecision =
  | { kind: "link"; experience_id: string }
  | { kind: "ask"; candidates: LinkCandidate[] }
  | { kind: "none" };

/**
 * What to do with a new fact. `link` when the best experience reaches the high threshold, with no tie at the top.
 * `ask` when the best reaches the medium threshold (or a high one is tied): the candidates are the experiences at or
 * above medium, best first, at most ASK_MAX_CANDIDATES. Equal similarities keep the input order. Otherwise `none`.
 */
export function linkDecision(
  factVec: number[],
  experiences: ExperienceVector[],
  cfg: { autolinkHighCosine: number; autolinkMediumCosine: number },
): LinkDecision {
  const ranked = experiences
    .map((e, index) => ({ e, index, sim: cosine(factVec, e.vec) }))
    .filter((x) => x.sim > 0 && x.sim >= cfg.autolinkMediumCosine)
    .sort((a, b) => b.sim - a.sim || a.index - b.index);
  if (ranked.length === 0) return { kind: "none" };
  const best = ranked[0];
  const tied = ranked.length > 1 && best.sim - ranked[1].sim <= TIE_EPSILON;
  if (best.sim >= cfg.autolinkHighCosine && !tied) return { kind: "link", experience_id: best.e.id };
  return {
    kind: "ask",
    candidates: ranked.slice(0, ASK_MAX_CANDIDATES).map((x) => ({ experience_id: x.e.id, title: x.e.title })),
  };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The master bullets of the entry an experience mirrors (none when it has no entry on the master). */
export function bulletsForEntry(master: Resume | null, entryId: string | null): string[] {
  if (!master || !entryId) return [];
  for (const s of master.sections) {
    for (const it of s.items) {
      if (it.id === entryId) return it.bullets.map((b) => b.text).filter((t) => t.trim());
    }
  }
  return [];
}

/**
 * The text embedded for an experience: "title — org: bullets and linked facts". Pure. Capped in length so one long
 * experience does not dominate the request.
 */
export function experienceEmbeddingText(e: Pick<Experience, "title" | "org">, bullets: string[], factTexts: string[]): string {
  const head = e.org?.trim() ? `${oneLine(e.title)} — ${oneLine(e.org)}` : oneLine(e.title);
  const body = [...bullets, ...factTexts].map(oneLine).filter(Boolean).join("; ").slice(0, SUMMARY_MAX_CHARS);
  return body ? `${head}: ${body}` : head;
}

/**
 * Embeds the experiences that have no vector yet, at most `limit` attempts per call. Each new vector goes into `vectors`
 * and to `save`. A failed embedding or save is skipped (it never blocks the caller). Returns how many were embedded.
 */
export async function ensureExperienceVectors<E extends Pick<Experience, "id">>(
  experiences: E[],
  vectors: Map<string, number[]>,
  textOf: (e: E) => string,
  embed: (text: string) => Promise<number[]>,
  save: (id: string, vector: number[]) => Promise<void>,
  limit: number = ENSURE_EMBED_LIMIT,
): Promise<number> {
  let attempts = 0;
  let done = 0;
  for (const e of experiences) {
    if (vectors.has(e.id)) continue;
    if (attempts >= limit) break;
    attempts++;
    let vec: number[];
    try {
      vec = await embed(textOf(e));
    } catch {
      continue;
    }
    vectors.set(e.id, vec);
    done++;
    try {
      await save(e.id, vec);
    } catch (err) {
      console.warn("tutor: saving an experience embedding failed:", err);
    }
  }
  return done;
}

/** A fact the tutor asked about in the last message, with the experiences it may belong to. */
export type PendingLink = { fact: Fact; candidates: LinkCandidate[] };

/**
 * The open question of the previous turn, if the last message asked which experience a fact belongs to and the fact
 * is still unlinked. Read from the stored action results (`applied.link_candidates`), so the next turn can answer
 * the chip. Null otherwise.
 */
export function pendingLinkFrom(history: TutorMessage[], facts: Fact[]): PendingLink | null {
  const last = history[history.length - 1];
  if (!last || last.role !== "assistant") return null;
  for (const r of last.actions) {
    if (isRejectedSave(r)) continue;
    const candidates = r.applied?.link_candidates;
    const factId = r.applied?.fact?.id;
    if (!candidates?.length || !factId) continue;
    const fact = facts.find((f) => f.id === factId);
    if (!fact || fact.experience_id) continue;
    return { fact, candidates };
  }
  return null;
}
