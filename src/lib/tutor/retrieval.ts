import type { Fact } from "../types";
import { cosine } from "./memory";
import type { Experience } from "./types";

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export type RetrievalOptions = {
  budgetTokens: number;
  topK: number;
  queryVector: number[] | null;
  factVectors: Map<string, number[]>;
  experienceVectors: Map<string, number[]>;
  focusExperienceId?: string | null;
};

export type MemorySelection = {
  experiences: Experience[];
  facts: Fact[];
  omittedFacts: number;
};

type Ranked<T> = { item: T; index: number; score: number };

function rank<T>(items: T[], score: (item: T) => number): Ranked<T>[] {
  return items
    .map((item, index) => ({ item, index, score: score(item) }))
    .sort((a, b) => {
      // Explicit comparison: subtracting equal infinities gives NaN, which would make the order depend on the sort.
      if (a.score !== b.score) return a.score > b.score ? -1 : 1;
      return a.index - b.index;
    });
}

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
