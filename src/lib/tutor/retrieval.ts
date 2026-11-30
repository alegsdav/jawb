/**
 * Memory retrieval for a turn (spec §1.5). When the memory block is over the token budget, the prompt carries only
 * what is relevant: every experience (the focus first, then by similarity to the message), and the most similar facts
 * plus every fact linked to the focus experience. Deterministic: ties keep the input order, and without a query vector
 * the most recent facts stand in for the similarity ranking.
 */
import type { Fact } from "../types";
import { cosine } from "./memory";
import type { Experience } from "./types";

/** Rough token count of a text: a quarter of its characters (enough to compare against a budget). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export type RetrievalOptions = {
  /** Token budget for the memory block; above it, the selection below replaces everything. */
  budgetTokens: number;
  /** How many of the most similar active facts are kept (plus the focus's own facts). */
  topK: number;
  /** The embedding of the student's message; null when it could not be computed (recency is used instead). */
  queryVector: number[] | null;
  factVectors: Map<string, number[]>;
  experienceVectors: Map<string, number[]>;
  /** The experience the student has selected (a bullet's or entry's experience), if any. */
  focusExperienceId?: string | null;
};

export type MemorySelection = {
  experiences: Experience[];
  facts: Fact[];
  /** Active facts left out of the prompt. */
  omittedFacts: number;
};

type Ranked<T> = { item: T; index: number; score: number };

/** Sorts best first; equal scores keep the input order. */
function rank<T>(items: T[], score: (item: T) => number): Ranked<T>[] {
  return items
    .map((item, index) => ({ item, index, score: score(item) }))
    .sort((a, b) => {
      // Explicit comparison: subtracting equal infinities gives NaN, which would make the order depend on the sort.
      if (a.score !== b.score) return a.score > b.score ? -1 : 1;
      return a.index - b.index;
    });
}

/**
 * The memory the prompt keeps for this message. Experiences: the focus first, then the rest by similarity (all of them
 * are kept). Facts: the `topK` most similar active facts, plus every active fact linked to the focus experience. Without
 * a query vector, facts rank by recency (newest first) instead. Output keeps the input order.
 */
export function selectMemory(
  input: { experiences: Experience[]; facts: Fact[] },
  opts: Pick<RetrievalOptions, "topK" | "queryVector" | "factVectors" | "experienceVectors" | "focusExperienceId">,
): MemorySelection {
  const q = opts.queryVector;
  const focusId = opts.focusExperienceId ?? null;

  const experienceRanks = rank(input.experiences, (e) =>
    e.id === focusId ? Number.POSITIVE_INFINITY : q && opts.experienceVectors.has(e.id) ? cosine(q, opts.experienceVectors.get(e.id)!) : -1,
  );
  const experiences = experienceRanks.map((r) => r.item);

  const active = input.facts.filter((f) => f.active);
  const factScore = (f: Fact): number => {
    if (q) {
      const v = opts.factVectors.get(f.id);
      return v ? cosine(q, v) : Number.NEGATIVE_INFINITY;
    }
    return Date.parse(f.created_at) || 0;
  };
  const top = new Set(
    rank(active, factScore)
      .slice(0, Math.max(0, opts.topK))
      .map((r) => r.item.id),
  );
  const keep = new Set(active.filter((f) => top.has(f.id) || (focusId !== null && f.experience_id === focusId)).map((f) => f.id));
  const facts = input.facts.filter((f) => keep.has(f.id));
  return { experiences, facts, omittedFacts: active.length - keep.size };
}
