import { writeFileSync } from "node:fs";
import { afterAll, describe, it } from "vitest";
import type { TokenUsage } from "@/lib/gemini";
import { buildBreakdown } from "@/lib/posting/breakdown";
import { buildMatchMap } from "@/lib/posting/match";
import { CASES } from "./cases";
import { GenerateError, modelFromEnv, type SetupModel } from "./models";
import {
  embedUnavailable,
  scoreBreakdown,
  scoreMatch,
  summarize,
  toMatchInput,
  tokensOf,
  totalCost,
  type BreakdownScores,
  type MatchScores,
  type Scored,
} from "./scoring";

const HAS_KEY = Boolean(process.env.GEMINI_API_KEY);

type Call = { json: unknown; usage: TokenUsage | null; error?: string };
type Run = Scored & { calls: Call[]; error: string | null };

const breakdownRuns: Run[] = [];
const matchRuns: Run[] = [];
let modelName = "";

function recording(model: SetupModel, calls: Call[]) {
  return async (prompt: string): Promise<unknown> => {
    const call: Call = { json: null, usage: null };
    calls.push(call);
    try {
      const out = await model.generate(prompt);
      call.json = out.json;
      call.usage = out.usage;
      return out.json;
    } catch (e) {
      call.error = e instanceof Error ? e.message : String(e);
      if (e instanceof GenerateError) call.usage = e.usage;
      throw e;
    }
  };
}

function run(caseId: string, scores: Record<string, number> | null, calls: Call[], model: string, error: unknown): Run {
  const usages = calls.map((c) => c.usage);
  return {
    caseId,
    failed: error !== null,
    error: error === null ? null : error instanceof Error ? error.message : String(error),
    scores: scores ?? {},
    calls,
    tokens: tokensOf(usages),
    cost: totalCost(model, usages),
  };
}

const round = (scores: Record<string, number>) =>
  Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, Number(v.toFixed(3))]));

const money = (v: number | null) => (v === null ? "n/a" : `$${v.toFixed(5)}`);

function table(title: string, runs: Run[]) {
  const total = summarize(runs);
  const rows = runs.map((r) => ({
    case: r.caseId,
    failed: r.failed,
    ...round(r.scores),
    calls: r.calls.length,
    tokens: r.tokens,
    cost: money(r.cost),
  }));
  console.log(`${title} (${modelName})`);
  console.table([
    ...rows,
    {
      case: "TOTAL (mean of passing cases)",
      failed: total.failed,
      ...round(total.means),
      calls: runs.reduce((s, r) => s + r.calls.length, 0),
      tokens: total.tokens,
      cost: money(total.cost),
    },
  ]);
}

describe("Setup: posting breakdown and match map on made-up postings", () => {
  if (!HAS_KEY) {
    console.warn("[eval:setup] GEMINI_API_KEY is not set. Skipping the live setup evals. Set the key to run them.");
  }

  afterAll(() => {
    if (breakdownRuns.length === 0 && matchRuns.length === 0) return;
    table("Posting breakdown", breakdownRuns);
    table("Match map", matchRuns);
    const out = process.env.SETUP_EVAL_OUT;
    if (out) {
      writeFileSync(
        out,
        JSON.stringify({ model: modelName, generatedAt: new Date().toISOString(), breakdown: breakdownRuns, match: matchRuns }, null, 2),
      );
    }
  });

  for (const c of CASES) {
    it.skipIf(!HAS_KEY)(c.id, async () => {
      const model = modelFromEnv();
      modelName = model.name;

      const breakdownCalls: Call[] = [];
      let breakdownScores: BreakdownScores | null = null;
      let breakdownError: unknown = null;
      try {
        const breakdown = await buildBreakdown(c.posting, { generate: recording(model, breakdownCalls) });
        breakdownScores = scoreBreakdown(c, breakdown);
      } catch (e) {
        breakdownError = e;
      }
      breakdownRuns.push(run(c.id, breakdownScores, breakdownCalls, model.name, breakdownError));

      const matchCalls: Call[] = [];
      let matchScores: MatchScores | null = null;
      let matchError: unknown = null;
      try {
        const map = await buildMatchMap(toMatchInput(c), {
          embed: embedUnavailable,
          factVectors: new Map(),
          generate: recording(model, matchCalls),
        });
        matchScores = scoreMatch(c, matchCalls[matchCalls.length - 1].json, map);
      } catch (e) {
        matchError = e;
      }
      matchRuns.push(run(c.id, matchScores, matchCalls, model.name, matchError));

      if (breakdownError !== null) throw breakdownError;
      if (matchError !== null) throw matchError;
    });
  }
});
