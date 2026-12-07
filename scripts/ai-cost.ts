import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

export const PRICES: Record<string, { input: number; output: number; cachedInput?: number; source: string }> = {
  "gemini-4-hydrogen": {
    input: 1.5,
    output: 7.5,
    source: "Google Gemini 4 Hydrogen announcement, Dec 2026; thinking billed as output",
  },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cachedInput: 0.01,
    source: "Anthropic pricing, prompts up to 100K tokens, Dec 2026",
  },
};

export const DEFAULT_MODEL = "gemini-4-hydrogen";

const SETUP_ACTIONS = ["posting_breakdown", "match_map", "tutor_job_opener"];
const DEFAULT_DAYS = 30;

export type UsageRow = {
  action: string;
  model: string;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  status: "pending" | "ok" | "failed";
  created_at: string;
  user_id: string;
};

export type JobTurns = { jobs: number; userMessages: number };

export function parseArgs(argv: string[]): { days: number; turnsPerJob: number | null } {
  const [rawDays, rawTurns] = argv;
  const days = rawDays === undefined ? DEFAULT_DAYS : Number(rawDays);
  if (!Number.isInteger(days) || days < 1) throw new Error("days must be a positive whole number.");
  let turnsPerJob: number | null = null;
  if (rawTurns !== undefined && rawTurns !== "-") {
    turnsPerJob = Number(rawTurns);
    if (!Number.isFinite(turnsPerJob) || turnsPerJob <= 0 || rawTurns.trim() === "") {
      throw new Error("turnsPerJob must be a positive number.");
    }
  }
  return { days, turnsPerJob };
}

export function thinkingTokens(row: Pick<UsageRow, "prompt_tokens" | "output_tokens" | "total_tokens">): number {
  return Math.max(0, row.total_tokens - row.prompt_tokens - row.output_tokens);
}

export function effectiveModel(row: Pick<UsageRow, "model">): string {
  return row.model === "" ? DEFAULT_MODEL : row.model;
}

export function rowCost(row: Pick<UsageRow, "model" | "prompt_tokens" | "output_tokens" | "total_tokens" | "cached_tokens">): number | null {
  const price = PRICES[effectiveModel(row)];
  if (!price) return null;
  const cached = row.cached_tokens;
  const uncached = row.prompt_tokens - cached;
  const cachedRate = price.cachedInput ?? price.input;
  const output = row.output_tokens + thinkingTokens(row);
  return (uncached * price.input + cached * cachedRate + output * price.output) / 1e6;
}

export type ActionSummary = {
  action: string;
  models: string[];
  calls: number;
  avgInput: number;
  avgCached: number;
  avgOutput: number;
  avgThinking: number;
  avgCost: number | null;
  totalCost: number | null;
};

export type Summary = {
  actions: ActionSummary[];
  failed: number;
  cachedShare: number | null;
};

function sumOrNull(values: (number | null)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (v === null) return null;
    total += v;
  }
  return total;
}

export function summarize(rows: UsageRow[]): Summary {
  const ok = rows.filter((r) => r.status === "ok");
  const failed = rows.length - ok.length;
  const groups = new Map<string, UsageRow[]>();
  for (const r of ok) groups.set(r.action, [...(groups.get(r.action) ?? []), r]);
  const actions: ActionSummary[] = [...groups].map(([action, list]) => {
    const n = list.length;
    const avg = (f: (r: UsageRow) => number) => list.reduce((s, r) => s + f(r), 0) / n;
    const costs = list.map(rowCost);
    const totalCost = sumOrNull(costs);
    return {
      action,
      models: [...new Set(list.map(effectiveModel))].sort(),
      calls: n,
      avgInput: avg((r) => r.prompt_tokens),
      avgCached: avg((r) => r.cached_tokens),
      avgOutput: avg((r) => r.output_tokens),
      avgThinking: avg(thinkingTokens),
      avgCost: totalCost === null ? null : totalCost / n,
      totalCost,
    };
  });
  const tutor = ok.filter((r) => r.action === "tutor_message");
  const prompt = tutor.reduce((s, r) => s + r.prompt_tokens, 0);
  const cached = tutor.reduce((s, r) => s + r.cached_tokens, 0);
  return { actions, failed, cachedShare: prompt === 0 ? null : cached / prompt };
}

export type JobCost = {
  setup: number | null;
  missingSetup: string[];
  jobs: number;
  userMessages: number;
  measuredTurns: number;
  tutorPerTurn: number | null;
  measuredCost: number | null;
  assumedTurns: number | null;
  assumedCost: number | null;
};

export function costPerJob(summary: Summary, jobTurns: JobTurns, assumedTurns: number | null = null): JobCost {
  const byAction = new Map(summary.actions.map((a) => [a.action, a]));
  const missingSetup = SETUP_ACTIONS.filter((a) => !byAction.has(a));
  const setupCosts = SETUP_ACTIONS.map((a) => {
    const entry = byAction.get(a);
    return entry ? entry.avgCost : 0;
  });
  const setup = sumOrNull(setupCosts);
  const tutor = byAction.get("tutor_message");
  const tutorPerTurn = tutor ? tutor.avgCost : 0;
  const measuredTurns = jobTurns.jobs > 0 ? jobTurns.userMessages / jobTurns.jobs : 0;
  const at = (turns: number) => (setup === null || tutorPerTurn === null ? null : setup + tutorPerTurn * turns);
  return {
    setup,
    missingSetup,
    jobs: jobTurns.jobs,
    userMessages: jobTurns.userMessages,
    measuredTurns,
    tutorPerTurn,
    measuredCost: at(measuredTurns),
    assumedTurns,
    assumedCost: assumedTurns === null ? null : at(assumedTurns),
  };
}

const money = (v: number | null) => (v === null ? "n/a" : `$${v.toFixed(4)}`);
const count = (v: number) => v.toFixed(0);

async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

function printReport(
  days: number,
  since: Date,
  summary: Summary,
  cost: JobCost,
  unpriced: string[],
  hasAssumed: boolean,
) {
  const now = new Date();
  console.log(`AI cost, ${since.toISOString().slice(0, 10)} to ${now.toISOString().slice(0, 10)} (last ${days} days)`);
  console.log("");
  const header = ["action", "model(s)", "calls", "avg in", "avg cached", "avg out", "avg thinking", "avg $", "total $"];
  const rows = [...summary.actions]
    .sort((a, b) => (b.totalCost ?? -1) - (a.totalCost ?? -1))
    .map((a) => [
      a.action,
      a.models.join(", "),
      count(a.calls),
      count(a.avgInput),
      count(a.avgCached),
      count(a.avgOutput),
      count(a.avgThinking),
      money(a.avgCost),
      money(a.totalCost),
    ]);
  const table = [header, ...rows];
  const widths = header.map((_, i) => Math.max(...table.map((r) => r[i].length)));
  for (const r of table) console.log(r.map((c, i) => c.padEnd(widths[i])).join("  "));
  if (rows.length === 0) console.log("(no successful AI calls in this range)");
  console.log("");
  console.log(
    `Tutor cached share: ${summary.cachedShare === null ? "n/a" : `${(summary.cachedShare * 100).toFixed(1)}%`}`,
  );
  console.log(`Failed calls (not counted above): ${summary.failed}`);
  console.log("");
  console.log("Cost per job");
  console.log(`  Setup (posting_breakdown + match_map + tutor_job_opener): ${money(cost.setup)}`);
  if (cost.missingSetup.length > 0) console.log(`  Missing setup actions (counted as $0): ${cost.missingSetup.join(", ")}`);
  console.log(`  Tutor $ per turn: ${money(cost.tutorPerTurn)}`);
  console.log(`  Measured: ${cost.jobs} jobs, ${cost.userMessages} user turns, ${cost.measuredTurns.toFixed(2)} turns per job`);
  console.log(`  Cost per job at measured turns: ${money(cost.measuredCost)}`);
  if (hasAssumed) console.log(`  Cost per job at assumed ${cost.assumedTurns} turns: ${money(cost.assumedCost)}`);
  if (!hasAssumed && cost.jobs === 0) {
    console.log("  No job-page tutor messages in this range: pass turnsPerJob to estimate");
  }
  console.log("");
  console.log(
    `Empty model rows were priced as ${DEFAULT_MODEL}. Tutor rows have no thinking count (their thinking is 0).`,
  );
  console.log(`Models with no price (cost shown as n/a): ${unpriced.length > 0 ? unpriced.join(", ") : "none"}`);
  console.log("");
  console.log("Prices ($ per million tokens)");
  for (const [model, p] of Object.entries(PRICES)) {
    console.log(
      `  ${model}: input ${p.input}, cached ${p.cachedInput ?? `${p.input} (no discount)`}, output ${p.output}. Source: ${p.source}`,
    );
  }
}

async function main() {
  let args: { days: number; turnsPerJob: number | null };
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(
      `${(e as Error).message}\nUsage: node --env-file=.env.local scripts/ai-cost.ts [days] [turnsPerJob]`,
    );
    process.exit(1);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (e.g. node --env-file=.env.local ...).");
    process.exit(1);
  }
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const since = new Date(Date.now() - args.days * 86400000).toISOString();
  let usage: UsageRow[];
  let userTurns: { job_id: string }[];
  try {
    usage = await fetchAll<UsageRow>((from, to) =>
      admin
        .from("ai_usage")
        .select("action, model, prompt_tokens, output_tokens, total_tokens, cached_tokens, status, created_at, user_id")
        .gte("created_at", since)
        .order("created_at")
        .order("id")
        .range(from, to),
    );
    userTurns = await fetchAll<{ job_id: string }>((from, to) =>
      admin
        .from("tutor_messages")
        .select("job_id")
        .eq("role", "user")
        .not("job_id", "is", null)
        .gte("created_at", since)
        .order("created_at")
        .order("id")
        .range(from, to),
    );
  } catch (e) {
    console.error(`Couldn't read the usage log: ${(e as Error).message}`);
    process.exit(1);
  }
  const summary = summarize(usage);
  const jobs = new Set(userTurns.map((t) => t.job_id)).size;
  const cost = costPerJob(summary, { jobs, userMessages: userTurns.length }, args.turnsPerJob);
  const unpriced = [...new Set(usage.map(effectiveModel).filter((m) => !PRICES[m]))].sort();
  printReport(args.days, new Date(since), summary, cost, unpriced, args.turnsPerJob !== null);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
