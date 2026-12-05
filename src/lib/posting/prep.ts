import "server-only";
import { buildBreakdown, isBreakdownStale, type PostingBreakdown } from "./breakdown";
import { buildMatchMap, isMatchStale, matchInputsHash, type MatchInput, type MatchMap } from "./match";
import { bulletTextMap } from "../resume";
import type { Experience, SavedBullet } from "../tutor/types";
import type { Fact, Resume } from "../types";

export class PrepError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "PrepError";
  }
}

export type PrepMemory = {
  facts: Fact[];
  experiences: Experience[];
  savedBullets: SavedBullet[];
  factVectors: Map<string, number[]>;
};

export type PrepDeps = {
  loadJob(): Promise<{ description: string } | null>;
  loadCopy(): Promise<Resume | null>;
  loadTailoring(): Promise<{ breakdown: PostingBreakdown | null; match: MatchMap | null }>;
  loadMemory(): Promise<PrepMemory>;
  saveBreakdown(b: PostingBreakdown): Promise<void>;
  saveMatch(m: MatchMap): Promise<void>;
  generateBreakdown(prompt: string): Promise<unknown>;
  generateMatch(prompt: string): Promise<unknown>;
  embed(texts: string[]): Promise<number[][]>;
  now?: () => Date;
};

export type PrepResult = {
  breakdown: PostingBreakdown;
  match: MatchMap;
  built: { breakdown: boolean; match: boolean };
};

export async function runPrep(deps: PrepDeps): Promise<PrepResult> {
  const job = await deps.loadJob();
  if (!job) throw new PrepError(404, "This job no longer exists. It may have been deleted.");
  const copy = await deps.loadCopy();
  if (!copy) throw new PrepError(400, "This job has no tailored copy yet. Reload the page.");
  if (!job.description.trim()) throw new PrepError(400, "This job has no posting text. Paste the job description first.");

  const now = deps.now ?? (() => new Date());
  const stored = await deps.loadTailoring();

  const freshBreakdown = stored.breakdown && !isBreakdownStale(stored.breakdown, job.description) ? stored.breakdown : null;
  const breakdownBuilt = freshBreakdown === null;
  const breakdown =
    freshBreakdown ?? (await buildBreakdown(job.description, { generate: deps.generateBreakdown, now }));
  if (breakdownBuilt) await deps.saveBreakdown(breakdown);

  const memory = await deps.loadMemory();
  const input: MatchInput = {
    breakdown,
    copyBullets: bulletTextMap(copy),
    facts: memory.facts,
    experiences: memory.experiences,
    savedBullets: memory.savedBullets,
  };
  const hash = matchInputsHash(input);
  const freshMatch = !breakdownBuilt && stored.match && !isMatchStale(stored.match, hash) ? stored.match : null;
  const matchBuilt = freshMatch === null;
  const match =
    freshMatch ??
    (await buildMatchMap(input, {
      embed: deps.embed,
      factVectors: memory.factVectors,
      generate: deps.generateMatch,
      now,
    }));
  if (matchBuilt) await deps.saveMatch(match);

  return { breakdown, match, built: { breakdown: breakdownBuilt, match: matchBuilt } };
}
