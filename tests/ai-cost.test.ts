import { describe, expect, it } from "vitest";
import {
  costPerJob, DEFAULT_MODEL, parseArgs, rowCost, summarize, thinkingTokens, type UsageRow,
} from "../scripts/ai-cost";

const row = (over: Partial<UsageRow> = {}): UsageRow => ({
  action: "tutor_message",
  model: "gemini-4-hydrogen",
  prompt_tokens: 1000,
  output_tokens: 200,
  total_tokens: 1500,
  cached_tokens: 0,
  status: "ok",
  created_at: "2026-12-01T00:00:00Z",
  user_id: "u1",
  ...over,
});

describe("ai-cost arguments", () => {
  it("defaults to 30 days and no assumed turns", () => {
    expect(parseArgs([])).toEqual({ days: 30, turnsPerJob: null });
  });

  it("takes a whole number of days and an optional turns per job", () => {
    expect(parseArgs(["7"])).toEqual({ days: 7, turnsPerJob: null });
    expect(parseArgs(["7", "4.5"])).toEqual({ days: 7, turnsPerJob: 4.5 });
    expect(parseArgs(["90", "-"])).toEqual({ days: 90, turnsPerJob: null });
  });

  it("refuses invalid days and turns per job", () => {
    expect(() => parseArgs(["0"])).toThrow(/positive whole number/);
    expect(() => parseArgs(["1.5"])).toThrow(/positive whole number/);
    expect(() => parseArgs(["abc"])).toThrow(/positive whole number/);
    expect(() => parseArgs(["7", "0"])).toThrow(/turnsPerJob/);
    expect(() => parseArgs(["7", "-3"])).toThrow(/turnsPerJob/);
    expect(() => parseArgs(["7", ""])).toThrow(/turnsPerJob/);
  });
});

describe("thinkingTokens", () => {
  it("is total minus prompt minus output, never below zero", () => {
    expect(thinkingTokens(row())).toBe(300);
    expect(thinkingTokens(row({ total_tokens: 0 }))).toBe(0);
  });
});

describe("rowCost", () => {
  it("prices hydrogen with cached tokens charged at the full input rate", () => {
    const r = row({ cached_tokens: 400 });
    expect(rowCost(r)).toBeCloseTo((600 * 1.5 + 400 * 1.5 + 500 * 7.5) / 1e6, 12);
  });

  it("prices haiku cached tokens at its cached rate", () => {
    const r = row({ model: "claude-haiku-5-5", cached_tokens: 400, total_tokens: 1200, output_tokens: 200 });
    expect(rowCost(r)).toBeCloseTo((600 * 0.1 + 400 * 0.01 + 200 * 0.5) / 1e6, 12);
  });

  it("prices an empty model as the default model", () => {
    expect(DEFAULT_MODEL).toBe("gemini-4-hydrogen");
    expect(rowCost(row({ model: "" }))).toBe(rowCost(row()));
  });

  it("returns null for a model with no price", () => {
    expect(rowCost(row({ model: "mystery-model" }))).toBeNull();
  });
});

describe("summarize", () => {
  const rows: UsageRow[] = [
    row({ prompt_tokens: 1000, cached_tokens: 500, output_tokens: 100, total_tokens: 1100 }),
    row({ prompt_tokens: 3000, cached_tokens: 0, output_tokens: 300, total_tokens: 3300 }),
    row({ status: "failed", prompt_tokens: 9000, cached_tokens: 9000, output_tokens: 9000, total_tokens: 9000 }),
    row({ action: "match_map", model: "", prompt_tokens: 200, cached_tokens: 0, output_tokens: 50, total_tokens: 250 }),
  ];

  it("leaves failed rows out of the averages but counts them", () => {
    const s = summarize(rows);
    expect(s.failed).toBe(1);
    const tutor = s.actions.find((a) => a.action === "tutor_message")!;
    expect(tutor.calls).toBe(2);
    expect(tutor.avgInput).toBe(2000);
    expect(tutor.avgCached).toBe(250);
    expect(tutor.avgOutput).toBe(200);
    expect(tutor.avgThinking).toBe(0);
    expect(tutor.totalCost).not.toBeNull();
    expect(tutor.avgCost).toBeCloseTo(tutor.totalCost! / 2, 12);
  });

  it("computes the tutor cached share from prompt tokens of ok tutor rows", () => {
    expect(summarize(rows).cachedShare).toBeCloseTo(500 / 4000, 12);
  });

  it("gives a null cost when any row is unpriced", () => {
    const s = summarize([...rows, row({ action: "tutor_message", model: "mystery-model" })]);
    const tutor = s.actions.find((a) => a.action === "tutor_message")!;
    expect(tutor.avgCost).toBeNull();
    expect(tutor.totalCost).toBeNull();
  });

  it("has no cached share without tutor prompt tokens", () => {
    expect(summarize([]).cachedShare).toBeNull();
  });
});

describe("costPerJob", () => {
  const priced = (action: string, cost: number) => ({
    action, models: ["x"], calls: 1, avgInput: 0, avgCached: 0, avgOutput: 0, avgThinking: 0, avgCost: cost, totalCost: cost,
  });

  it("adds setup actions once per job and tutor cost per user turn", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01), priced("match_map", 0.02), priced("tutor_job_opener", 0.03), priced("tutor_message", 0.005)],
      failed: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 2, userMessages: 6 });
    expect(c.setup).toBeCloseTo(0.06, 12);
    expect(c.missingSetup).toEqual([]);
    expect(c.measuredTurns).toBe(3);
    expect(c.tutorPerTurn).toBe(0.005);
    expect(c.measuredCost).toBeCloseTo(0.06 + 0.015, 12);
    expect(c.assumedTurns).toBeNull();
    expect(c.assumedCost).toBeNull();
  });

  it("counts a setup action with no calls as zero and lists it as missing", () => {
    const summary = { actions: [priced("tutor_message", 0.005)], failed: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 1, userMessages: 2 });
    expect(c.setup).toBe(0);
    expect(c.missingSetup).toEqual(["posting_breakdown", "match_map", "tutor_job_opener"]);
    expect(c.measuredCost).toBeCloseTo(0.01, 12);
  });

  it("with zero jobs, measured turns are zero and the cost per job is the setup cost", () => {
    const summary = { actions: [priced("match_map", 0.02), priced("tutor_message", 0.005)], failed: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 0, userMessages: 0 });
    expect(c.measuredTurns).toBe(0);
    expect(c.measuredCost).toBeCloseTo(0.02, 12);
  });

  it("prices assumed turns per job alongside the measured ones", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01), priced("tutor_message", 0.005)],
      failed: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 0, userMessages: 0 }, 10);
    expect(c.measuredCost).toBeCloseTo(0.01, 12);
    expect(c.assumedTurns).toBe(10);
    expect(c.assumedCost).toBeCloseTo(0.01 + 0.05, 12);
  });

  it("returns a null cost when the tutor action is unpriced", () => {
    const summary = {
      actions: [{ ...priced("tutor_message", 0), avgCost: null, totalCost: null }],
      failed: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 1, userMessages: 1 }, 5);
    expect(c.measuredCost).toBeNull();
    expect(c.assumedCost).toBeNull();
  });
});
