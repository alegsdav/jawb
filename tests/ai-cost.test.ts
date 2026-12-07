import { describe, expect, it } from "vitest";
import {
  costPerJob, countJobTurns, DEFAULT_MODEL, parseArgs, rowCost, summarize, thinkingTokens, unpricedModels, type ActionSummary,
  type UsageRow,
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

const priced = (action: string, avgCost: number, calls = 1): ActionSummary => ({
  action,
  models: ["gemini-4-hydrogen"],
  calls,
  avgInput: 0,
  avgCached: 0,
  avgOutput: 0,
  avgThinking: 0,
  avgCost,
  totalCost: avgCost * calls,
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
    expect(() => parseArgs(["0"])).toThrow(/whole number from 1 to 36500/);
    expect(() => parseArgs(["1.5"])).toThrow(/whole number from 1 to 36500/);
    expect(() => parseArgs(["abc"])).toThrow(/whole number from 1 to 36500/);
    expect(() => parseArgs(["1000000000"])).toThrow(/whole number from 1 to 36500/);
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

  it("prices an empty model as the default model, or as the override given", () => {
    expect(DEFAULT_MODEL).toBe("gemini-4-hydrogen");
    expect(rowCost(row({ model: "" }))).toBe(rowCost(row()));
    expect(rowCost(row({ model: "" }), "claude-haiku-5-5")).toBe(rowCost(row({ model: "claude-haiku-5-5" })));
  });

  it("returns null for a model with no price", () => {
    expect(rowCost(row({ model: "mystery-model" }))).toBeNull();
  });
});

describe("unpricedModels", () => {
  it("lists models with tokens and no price, ignoring zero-token rows", () => {
    const rows = [
      row({ model: "mystery-model" }),
      row({ model: "other-mystery", total_tokens: 0, prompt_tokens: 0, output_tokens: 0 }),
      row({ model: "" }),
      row({ model: "claude-haiku-5-5" }),
    ];
    expect(unpricedModels(rows)).toEqual(["mystery-model"]);
  });

  it("maps empty models to the default model before checking prices", () => {
    expect(unpricedModels([row({ model: "" })], "unknown-default")).toEqual(["unknown-default"]);
  });
});

describe("summarize", () => {
  const rows: UsageRow[] = [
    row({ prompt_tokens: 1000, cached_tokens: 500, output_tokens: 100, total_tokens: 1100 }),
    row({ prompt_tokens: 3000, cached_tokens: 0, output_tokens: 300, total_tokens: 3300 }),
    row({ status: "failed", prompt_tokens: 9000, cached_tokens: 9000, output_tokens: 9000, total_tokens: 9000 }),
    row({ action: "match_map", model: "", prompt_tokens: 200, cached_tokens: 0, output_tokens: 50, total_tokens: 250 }),
    row({ action: "cover_letter", status: "pending", prompt_tokens: 100, cached_tokens: 0, output_tokens: 10, total_tokens: 110 }),
    row({ action: "company_research", status: "pending", prompt_tokens: 0, cached_tokens: 0, output_tokens: 0, total_tokens: 0 }),
  ];

  it("averages only ok rows and counts calls from them", () => {
    const tutor = summarize(rows).actions.find((a) => a.action === "tutor_message")!;
    expect(tutor.calls).toBe(2);
    expect(tutor.avgInput).toBe(2000);
    expect(tutor.avgCached).toBe(250);
    expect(tutor.avgOutput).toBe(200);
    expect(tutor.avgThinking).toBe(0);
  });

  it("prices failed rows with tokens into the total and the per-call cost", () => {
    const tutor = summarize(rows).actions.find((a) => a.action === "tutor_message")!;
    const expected = rowCost(rows[0])! + rowCost(rows[1])! + rowCost(rows[2])!;
    expect(tutor.totalCost).toBeCloseTo(expected, 12);
    expect(tutor.avgCost).toBeCloseTo(expected / 2, 12);
  });

  it("counts failed and pending rows separately", () => {
    const s = summarize(rows);
    expect(s.failed).toBe(1);
    expect(s.pending).toBe(2);
  });

  it("lists an action with only pending rows that have tokens, with zero calls and no average", () => {
    const cover = summarize(rows).actions.find((a) => a.action === "cover_letter")!;
    expect(cover.calls).toBe(0);
    expect(cover.avgCost).toBeNull();
    expect(cover.totalCost).toBeCloseTo(rowCost(rows[4])!, 12);
  });

  it("leaves out rows with no tokens that did not succeed", () => {
    expect(summarize(rows).actions.map((a) => a.action)).not.toContain("company_research");
  });

  it("computes the tutor cached share from prompt tokens of ok tutor rows", () => {
    expect(summarize(rows).cachedShare).toBeCloseTo(500 / 4000, 12);
  });

  it("gives a null cost when any priced row is unpriced", () => {
    const s = summarize([...rows, row({ model: "mystery-model" })]);
    const tutor = s.actions.find((a) => a.action === "tutor_message")!;
    expect(tutor.avgCost).toBeNull();
    expect(tutor.totalCost).toBeNull();
  });

  it("prices empty models with the default model given", () => {
    const s = summarize([row({ model: "" })], "claude-haiku-5-5");
    const tutor = s.actions[0];
    expect(tutor.models).toEqual(["claude-haiku-5-5"]);
    expect(tutor.totalCost).toBeCloseTo(rowCost(row({ model: "claude-haiku-5-5" }))!, 12);
  });

  it("has no cached share without tutor prompt tokens", () => {
    expect(summarize([]).cachedShare).toBeNull();
  });
});

describe("countJobTurns", () => {
  it("counts jobs from any role, job user turns, and all student messages", () => {
    const turns = countJobTurns([
      { job_id: null, role: "user" },
      { job_id: "j1", role: "assistant" },
      { job_id: "j1", role: "user" },
      { job_id: "j2", role: "user" },
      { job_id: null, role: "assistant" },
      { job_id: "j2", role: "assistant" },
    ]);
    expect(turns).toEqual({ jobs: 2, userMessages: 2, allUserMessages: 3 });
  });

  it("has no jobs for master-only messages", () => {
    expect(countJobTurns([{ job_id: null, role: "user" }])).toEqual({ jobs: 0, userMessages: 0, allUserMessages: 1 });
  });
});

describe("costPerJob", () => {
  it("spreads all setup spend, reruns included, over the posting breakdowns, and tutor spend over student messages", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01, 2), priced("match_map", 0.02, 6), priced("tutor_job_opener", 0.03, 2), priced("tutor_message", 0.005, 4)],
      failed: 0,
      pending: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 2, userMessages: 6, allUserMessages: 8 });
    expect(c.setup).toBeCloseTo((0.02 + 0.12 + 0.06) / 2, 12);
    expect(costPerJob(summary, { jobs: 9, userMessages: 6, allUserMessages: 8 }).setup).toBeCloseTo(0.1, 12);
    expect(c.missingSetup).toEqual([]);
    expect(c.measuredTurns).toBe(3);
    expect(c.tutorPerTurn).toBeCloseTo(0.02 / 8, 12);
    expect(c.measuredCost).toBeCloseTo(0.1 + (0.02 / 8) * 3, 12);
    expect(c.assumedCost).toBeNull();
  });

  it("counts a setup action with no calls as zero and lists it as missing", () => {
    const summary = { actions: [priced("tutor_message", 0.005, 2)], failed: 0, pending: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 1, userMessages: 2, allUserMessages: 2 });
    expect(c.setup).toBe(0);
    expect(c.missingSetup).toEqual(["posting_breakdown", "match_map", "tutor_job_opener"]);
    expect(c.measuredCost).toBeCloseTo(0.01, 12);
  });

  it("with zero jobs, the cost per job is the setup cost", () => {
    const summary = { actions: [priced("match_map", 0.02), priced("tutor_message", 0.005)], failed: 0, pending: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 0 });
    expect(c.measuredTurns).toBe(0);
    expect(c.measuredCost).toBeCloseTo(0.02, 12);
  });

  it("falls back to the tutor call average when there are no student messages", () => {
    const summary = { actions: [priced("posting_breakdown", 0.01), priced("tutor_message", 0.005, 4)], failed: 0, pending: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 0 }, 10);
    expect(c.tutorPerTurn).toBe(0.005);
    expect(c.assumedTurns).toBe(10);
    expect(c.assumedCost).toBeCloseTo(0.01 + 0.05, 12);
  });

  it("prices assumed turns per job alongside the measured ones", () => {
    const summary = { actions: [priced("posting_breakdown", 0.01), priced("tutor_message", 0.005)], failed: 0, pending: 0, cachedShare: null };
    const c = costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 2 }, 10);
    expect(c.measuredCost).toBeCloseTo(0.01, 12);
    expect(c.assumedCost).toBeCloseTo(0.01 + 0.0025 * 10, 12);
  });

  it("includes the spend of retries in the tutor cost per turn", () => {
    const summary = {
      actions: [{ ...priced("tutor_message", 0.005, 2), totalCost: 0.03 }],
      failed: 1,
      pending: 0,
      cachedShare: null,
    };
    expect(costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 3 }).tutorPerTurn).toBeCloseTo(0.01, 12);
  });

  it("returns a null cost when the tutor action is unpriced", () => {
    const summary = {
      actions: [{ ...priced("tutor_message", 0), avgCost: null, totalCost: null }],
      failed: 0,
      pending: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 1, userMessages: 1, allUserMessages: 1 }, 5);
    expect(c.measuredCost).toBeNull();
    expect(c.assumedCost).toBeNull();
  });

  it("counts the spend of a setup action whose calls all failed", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01, 2), { ...priced("tutor_job_opener", 0, 0), avgCost: null, totalCost: 0.04 }],
      failed: 2,
      pending: 0,
      cachedShare: null,
    };
    const c = costPerJob(summary, { jobs: 2, userMessages: 0, allUserMessages: 0 });
    expect(c.setup).toBeCloseTo((0.02 + 0.04) / 2, 12);
    expect(c.missingSetup).toEqual(["match_map", "tutor_job_opener"]);
  });

  it("shows an unpriced setup action as n/a, not $0", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01), { ...priced("match_map", 0), avgCost: null, totalCost: null }],
      failed: 0,
      pending: 0,
      cachedShare: null,
    };
    expect(costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 0 }).setup).toBeNull();
    expect(costPerJob(summary, { jobs: 2, userMessages: 0, allUserMessages: 0 }).setup).toBeNull();
  });

  it("does not add the optional per-job actions to the cost per job", () => {
    const summary = {
      actions: [priced("posting_breakdown", 0.01), priced("company_research", 0.5), priced("cover_letter", 0.7)],
      failed: 0,
      pending: 0,
      cachedShare: null,
    };
    expect(costPerJob(summary, { jobs: 0, userMessages: 0, allUserMessages: 0 }).setup).toBeCloseTo(0.01, 12);
  });
});
