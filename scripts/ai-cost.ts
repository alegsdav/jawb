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
const OPTIONAL_ACTIONS = ["company_research", "cover_letter"];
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

export type TutorTurnRow = { job_id: string | null; role: string };

export type JobTurns = { jobs: number; userMessages: number; allUserMessages: number };

export function parseArgs(argv: string[]): { days: number; turnsPerJob: number | null } {
  const [rawDays, rawTurns] = argv;
  const days = rawDays === undefined ? DEFAULT_DAYS : Number(rawDays);
  if (!Number.isInteger(days) || days < 1 || days > 36500) throw new Error("days must be a whole number from 1 to 36500.");
  let turnsPerJob: number | null = null;
  if (rawTurns !== undefined && rawTurns !== "-") {
    turnsPerJob = Number(rawTurns);
    if (!Number.isFinite(turnsPerJob) || turnsPerJob <= 0 || rawTurns.trim() === "") {
      throw new Error("turnsPerJob must be a positive number.");
    }
  }
  return { days, turnsPerJob };
}

export function countJobTurns(rows: TutorTurnRow[]): JobTurns {
  const jobIds = new Set(rows.flatMap((r) => (r.job_id === null ? [] : [r.job_id])));
  return {
    jobs: jobIds.size,
    userMessages: rows.filter((r) => r.role === "user" && r.job_id !== null).length,
    allUserMessages: rows.filter((r) => r.role === "user").length,
  };
}

export function thinkingTokens(row: Pick<UsageRow, "prompt_tokens" | "output_tokens" | "total_tokens">): number {
  return Math.max(0, row.total_tokens - row.prompt_tokens - row.output_tokens);
}

export function effectiveModel(row: Pick<UsageRow, "model">, defaultModel = DEFAULT_MODEL): string {
  return row.model === "" ? defaultModel : row.model;
}

type CostRow = Pick<UsageRow, "model" | "prompt_tokens" | "output_tokens" | "total_tokens" | "cached_tokens">;

export function rowCost(row: CostRow, defaultModel = DEFAULT_MODEL): number | null {
  const price = PRICES[effectiveModel(row, defaultModel)];
  if (!price) return null;
  const cached = row.cached_tokens;
  const uncached = row.prompt_tokens - cached;
  const cachedRate = price.cachedInput ?? price.input;
  const output = row.output_tokens + thinkingTokens(row);
  return (uncached * price.input + cached * cachedRate + output * price.output) / 1e6;
}

export function unpricedModels(rows: UsageRow[], defaultModel = DEFAULT_MODEL): string[] {
  const models = rows
    .filter((r) => r.total_tokens > 0)
    .map((r) => effectiveModel(r, defaultModel))
    .filter((m) => !PRICES[m]);
  return [...new Set(models)].sort();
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
  pending: number;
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

export function summarize(rows: UsageRow[], defaultModel = DEFAULT_MODEL): Summary {
  const groups = new Map<string, UsageRow[]>();
  for (const r of rows) {
    if (r.status !== "ok" && r.total_tokens === 0) continue;
    const list = groups.get(r.action);
    if (list) list.push(r);
    else groups.set(r.action, [r]);
  }
  const actions: ActionSummary[] = [...groups].map(([action, list]) => {
    const oks = list.filter((r) => r.status === "ok");
    const calls = oks.length;
    const avg = (f: (r: UsageRow) => number) => (calls === 0 ? 0 : oks.reduce((s, r) => s + f(r), 0) / calls);
    const priced = list.filter((r) => r.total_tokens > 0);
    const totalCost = sumOrNull(priced.map((r) => rowCost(r, defaultModel)));
    return {
      action,
      models: [...new Set(list.map((r) => effectiveModel(r, defaultModel)))].sort(),
      calls,
      avgInput: avg((r) => r.prompt_tokens),
      avgCached: avg((r) => r.cached_tokens),
      avgOutput: avg((r) => r.output_tokens),
      avgThinking: avg(thinkingTokens),
      avgCost: totalCost === null || calls === 0 ? null : totalCost / calls,
      totalCost,
    };
  });
  const tutor = rows.filter((r) => r.status === "ok" && r.action === "tutor_message");
  const prompt = tutor.reduce((s, r) => s + r.prompt_tokens, 0);
  const cached = tutor.reduce((s, r) => s + r.cached_tokens, 0);
  return {
    actions,
    failed: rows.filter((r) => r.status === "failed").length,
    pending: rows.filter((r) => r.status === "pending").length,
    cachedShare: prompt === 0 ? null : cached / prompt,
  };
}

export type JobCost = {
  setup: number | null;
  missingSetup: string[];
  jobs: number;
  userMessages: number;
  allUserMessages: number;
  measuredTurns: number;
  tutorPerTurn: number | null;
  measuredCost: number | null;
  assumedTurns: number | null;
  assumedCost: number | null;
};

function tutorSpendPerTurn(tutor: ActionSummary | undefined, allUserMessages: number): number | null {
  if (allUserMessages > 0) {
    const total = tutor ? tutor.totalCost : 0;
    return total === null ? null : total / allUserMessages;
  }
  return tutor && tutor.calls > 0 ? tutor.avgCost : 0;
}

const perJob = (total: number | null, jobs: number) => (total === null ? null : total / jobs);

export function costPerJob(summary: Summary, jobTurns: JobTurns, assumedTurns: number | null = null): JobCost {
  const byAction = new Map(summary.actions.map((a) => [a.action, a]));
  const called = (action: string) => {
    const entry = byAction.get(action);
    return entry && entry.calls > 0 ? entry : undefined;
  };
  const missingSetup = SETUP_ACTIONS.filter((a) => !called(a));
  const setup =
    jobTurns.jobs > 0
      ? perJob(sumOrNull(SETUP_ACTIONS.map((a) => (byAction.has(a) ? byAction.get(a)!.totalCost : 0))), jobTurns.jobs)
      : sumOrNull(SETUP_ACTIONS.map((a) => (called(a) ? called(a)!.avgCost : 0)));
  const tutorPerTurn = tutorSpendPerTurn(byAction.get("tutor_message"), jobTurns.allUserMessages);
  const measuredTurns = jobTurns.jobs > 0 ? jobTurns.userMessages / jobTurns.jobs : 0;
  const at = (turns: number) => (setup === null || tutorPerTurn === null ? null : setup + tutorPerTurn * turns);
  return {
    setup,
    missingSetup,
    jobs: jobTurns.jobs,
    userMessages: jobTurns.userMessages,
    allUserMessages: jobTurns.allUserMessages,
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
  for (let from = 0; ; ) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (rows.length === 0) return out;
    out.push(...rows);
    from += rows.length;
  }
}

function printReport(report: {
  days: number;
  since: Date;
  summary: Summary;
  cost: JobCost;
  unpriced: string[];
  hasAssumed: boolean;
  defaultModel: string;
}) {
  const { days, since, summary, cost, unpriced, hasAssumed, defaultModel } = report;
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
  if (rows.length === 0) console.log("(no AI calls in this range)");
  console.log("");
  console.log(
    `Tutor cached share: ${summary.cachedShare === null ? "n/a" : `${(summary.cachedShare * 100).toFixed(1)}%`}`,
  );
  console.log(
    `Failed calls: ${summary.failed}. Pending calls: ${summary.pending}. Both are left out of calls and averages; their tokens are priced into total $ and retries are in avg $.`,
  );
  console.log("");
  console.log("Cost per job");
  console.log(`  Setup per job (posting_breakdown + match_map + tutor_job_opener spend / jobs with a tutor opener, so reruns count): ${money(cost.setup)}`);
  if (cost.missingSetup.length > 0) console.log(`  Setup actions with no successful call (only failed spend counted): ${cost.missingSetup.join(", ")}`);
  console.log(`  Tutor $ per turn: ${money(cost.tutorPerTurn)}`);
  if (cost.allUserMessages > 0) {
    console.log(
      "  Tutor $ per turn = all tutor_message spend (chat turns and daily summaries) / all student messages, master and job. Job turns carry the posting data, so they cost somewhat more than this average.",
    );
  } else {
    console.log("  No student messages in this range: tutor $ per turn is the average tutor_message call cost.");
  }
  console.log(
    `  Measured: ${cost.jobs} jobs, ${cost.userMessages} job turns, ${cost.allUserMessages} student messages in all, ${cost.measuredTurns.toFixed(2)} job turns per job`,
  );
  console.log(`  Cost per job at measured turns: ${money(cost.measuredCost)}`);
  if (hasAssumed) console.log(`  Cost per job at assumed ${cost.assumedTurns} turns: ${money(cost.assumedCost)}`);
  if (!hasAssumed && cost.jobs === 0) {
    console.log("  No job-page tutor messages in this range: pass turnsPerJob to estimate");
  }
  const optional = OPTIONAL_ACTIONS.map(
    (a) => `${a} ${money(summary.actions.find((x) => x.action === a)?.avgCost ?? null)}`,
  ).join(", ");
  console.log(
    "  Estimate: ai_usage has no job id, so spend and jobs are matched by date range. Jobs set up before the range, deleted jobs or chats, and rows written while this runs skew the per-job figures.",
  );
  console.log(`Optional, avg per call (not in cost per job): ${optional}`);
  console.log("");
  console.log(
    `Empty model rows were priced as ${defaultModel}. Tutor rows have no thinking count (their thinking is 0).`,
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
  const defaultModel = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const since = new Date(Date.now() - args.days * 86400000).toISOString();
  let usage: UsageRow[];
  let turnRows: TutorTurnRow[];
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
    turnRows = await fetchAll<TutorTurnRow>((from, to) =>
      admin
        .from("tutor_messages")
        .select("job_id, role")
        .gte("created_at", since)
        .order("created_at")
        .order("id")
        .range(from, to),
    );
  } catch (e) {
    console.error(`Couldn't read the usage log: ${(e as Error).message}`);
    process.exit(1);
  }
  const summary = summarize(usage, defaultModel);
  const cost = costPerJob(summary, countJobTurns(turnRows), args.turnsPerJob);
  printReport({
    days: args.days,
    since: new Date(since),
    summary,
    cost,
    unpriced: unpricedModels(usage, defaultModel),
    hasAssumed: args.turnsPerJob !== null,
    defaultModel,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
