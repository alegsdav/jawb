import { describe, expect, it } from "vitest";
import { BreakdownError, postingHash, type PostingBreakdown } from "@/lib/posting/breakdown";
import { buildMatchMap, matchInputsHash, type MatchInput, type MatchMap } from "@/lib/posting/match";
import { PrepError, runPrep, type PrepDeps } from "@/lib/posting/prep";
import { bulletTextMap } from "@/lib/resume";
import type { Fact, Resume } from "@/lib/types";
import type { Experience, SavedBullet } from "@/lib/tutor/types";

const NOW = new Date("2026-12-05T10:00:00.000Z");
const DESCRIPTION = "Insight is hiring an Account Executive I.\n\nYou will build and manage your own book of business.";

const copy = (bulletText: string): Resume => ({
  version: 2,
  header: { name: "Ann", contact: "" },
  sections: [
    {
      id: "s1",
      title: "Experience",
      items: [
        {
          id: "i1",
          title: "Acme",
          subtitle: "",
          location: "",
          dates: "",
          bullets: [{ id: "b1", text: bulletText }],
        },
      ],
    },
  ],
});

const breakdown = (description = DESCRIPTION): PostingBreakdown => ({
  version: 1,
  overview: "An account executive role.",
  requirements: [
    { id: "r1", kind: "responsibility", text: "Build and manage your own book of business", weight: "must", order: 0, repeated: false },
    { id: "r2", kind: "qualification", text: "Cold calling experience is a plus", weight: "nice", order: 1, repeated: false },
  ],
  screening_terms: ["Salesforce"],
  source_hash: postingHash(description),
  created_at: NOW.toISOString(),
});

const fact: Fact = {
  id: "f1",
  text: "Cold called 40 local businesses",
  source: "resume",
  source_label: null,
  active: true,
  resume_id: null,
  bullet_id: null,
  entry_id: null,
  experience_id: null,
  message_id: null,
  created_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
};

const experiences: Experience[] = [
  {
    id: "e1",
    kind: "work",
    title: "Campus fundraising",
    org: "Student Union",
    dates: null,
    location: null,
    entry_id: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
  },
];

const savedBullets: SavedBullet[] = [];

const inputFor = (b: PostingBreakdown, bulletText: string): MatchInput => ({
  breakdown: b,
  copyBullets: bulletTextMap(copy(bulletText)),
  facts: [fact],
  experiences,
  savedBullets,
});

const storedMatch = (input: MatchInput): MatchMap => ({
  version: 1,
  requirements: [],
  bullets: [],
  inputs_hash: matchInputsHash(input),
  created_at: NOW.toISOString(),
});

const modelBreakdown = {
  overview: "An account executive role.",
  requirements: [
    { kind: "responsibility", text: "Build and manage your own book of business", weight: "must", order: 0, repeated: false },
    { kind: "qualification", text: "Cold calling experience is a plus", weight: "nice", order: 1, repeated: false },
  ],
  screening_terms: ["Salesforce"],
};

const modelMatch = {
  requirements: [
    {
      requirement_id: "r1",
      status: "matched",
      evidence: [{ kind: "fact", fact_id: "f1" }],
      reason: "Matches 'book of business': you cold called local businesses.",
    },
    { requirement_id: "r2", status: "not_shown", evidence: [], reason: "" },
  ],
  bullets: [{ bullet_id: "b1", requirement_ids: ["r1"], reason: "Shows outreach." }],
};

type Harness = {
  deps: PrepDeps;
  log: string[];
  generated: string[];
  embedded: string[][];
  counts: { memoryLoads: number };
};

function harness(opts: {
  job?: { description: string } | null;
  copy?: Resume | null;
  breakdown?: PostingBreakdown | null;
  match?: MatchMap | null;
  bulletText?: string;
  generateBreakdown?: (prompt: string) => Promise<unknown>;
}): Harness {
  const log: string[] = [];
  const generated: string[] = [];
  const embedded: string[][] = [];
  const counts = { memoryLoads: 0 };
  const job = opts.job === undefined ? { description: DESCRIPTION } : opts.job;
  const copyDoc = opts.copy === undefined ? copy(opts.bulletText ?? "Cold called 40 local businesses") : opts.copy;
  const deps: PrepDeps = {
    loadJob: async () => job,
    loadCopy: async () => copyDoc,
    loadTailoring: async () => ({ breakdown: opts.breakdown ?? null, match: opts.match ?? null }),
    loadMemory: async () => {
      counts.memoryLoads++;
      return { facts: [fact], experiences, savedBullets, factVectors: new Map([["f1", [1, 0]]]) };
    },
    saveBreakdown: async () => {
      log.push("saveBreakdown");
    },
    saveMatch: async () => {
      log.push("saveMatch");
    },
    generateBreakdown:
      opts.generateBreakdown ??
      (async () => {
        generated.push("breakdown");
        return modelBreakdown;
      }),
    buildMatch: (input, factVectors, now) =>
      buildMatchMap(input, {
        embed: async (texts) => {
          embedded.push(texts);
          return texts.map(() => [1, 0]);
        },
        factVectors,
        generate: async () => {
          generated.push("match");
          return modelMatch;
        },
        now,
      }),
    now: () => NOW,
  };
  return { deps, log, generated, embedded, counts };
}

describe("runPrep", () => {
  it("returns fresh state with no AI call and no save when the breakdown and map are current", async () => {
    const b = breakdown();
    const current = storedMatch(inputFor(b, "Cold called 40 local businesses"));
    const h = harness({ breakdown: b, match: current });
    const result = await runPrep(h.deps);
    expect(result.built).toEqual({ breakdown: false, match: false });
    expect(result.breakdown).toBe(b);
    expect(result.match).toBe(current);
    expect(h.generated).toEqual([]);
    expect(h.embedded).toEqual([]);
    expect(h.log).toEqual([]);
  });

  it("rebuilds and saves the breakdown, then the map, when the breakdown is stale", async () => {
    const stale = breakdown("An older posting text.");
    const h = harness({ breakdown: stale, match: storedMatch(inputFor(stale, "Cold called 40 local businesses")) });
    const result = await runPrep(h.deps);
    expect(result.built).toEqual({ breakdown: true, match: true });
    expect(result.breakdown.source_hash).toBe(postingHash(DESCRIPTION));
    expect(result.breakdown.requirements.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(result.match.requirements[0]).toMatchObject({ requirement_id: "r1", status: "matched" });
    expect(h.generated).toEqual(["breakdown", "match"]);
    expect(h.log).toEqual(["saveBreakdown", "saveMatch"]);
  });

  it("rebuilds only the map when the copy bullet text changed", async () => {
    const b = breakdown();
    const staleMatch = storedMatch(inputFor(b, "An older bullet"));
    const h = harness({ breakdown: b, match: staleMatch, bulletText: "Cold called 40 local businesses" });
    const result = await runPrep(h.deps);
    expect(result.built).toEqual({ breakdown: false, match: true });
    expect(result.breakdown).toBe(b);
    expect(h.generated).toEqual(["match"]);
    expect(h.embedded).toHaveLength(1);
    expect(h.log).toEqual(["saveMatch"]);
  });

  it("builds both when nothing is stored yet", async () => {
    const h = harness({});
    const result = await runPrep(h.deps);
    expect(result.built).toEqual({ breakdown: true, match: true });
    expect(h.log).toEqual(["saveBreakdown", "saveMatch"]);
  });

  it("reads memory to check the map's inputs, even when the map turns out to be fresh", async () => {
    const b = breakdown();
    const h = harness({ breakdown: b, match: storedMatch(inputFor(b, "Cold called 40 local businesses")) });
    await runPrep(h.deps);
    expect(h.counts.memoryLoads).toBe(1);
  });

  it("answers 404 when the job no longer exists", async () => {
    const h = harness({ job: null });
    const failure = runPrep(h.deps);
    await expect(failure).rejects.toBeInstanceOf(PrepError);
    await expect(failure).rejects.toMatchObject({ status: 404, message: "This job no longer exists. It may have been deleted." });
    expect(h.generated).toEqual([]);
  });

  it("answers 400 when the job has no tailored copy", async () => {
    const h = harness({ copy: null });
    await expect(runPrep(h.deps)).rejects.toMatchObject({ status: 400, message: "This job has no tailored copy yet. Reload the page." });
    expect(h.log).toEqual([]);
  });

  it("answers 400 when the posting text is empty", async () => {
    const h = harness({ job: { description: "   " } });
    await expect(runPrep(h.deps)).rejects.toMatchObject({
      status: 400,
      message: "This job has no posting text. Paste the job description first.",
    });
    expect(h.generated).toEqual([]);
  });

  it("lets a BreakdownError through and saves nothing", async () => {
    const h = harness({
      generateBreakdown: async () => {
        return { overview: "" };
      },
    });
    await expect(runPrep(h.deps)).rejects.toBeInstanceOf(BreakdownError);
    expect(h.log).toEqual([]);
  });
});
