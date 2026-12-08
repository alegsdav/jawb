import type { PostingBreakdown, Requirement } from "@/lib/posting/breakdown";
import { bulletFit, type Fit, type MatchInput, type MatchMap, type MatchStatus, type RequirementInfo } from "@/lib/posting/match";
import type { TokenUsage } from "@/lib/gemini";
import type { Fact } from "@/lib/types";
import type { Experience } from "@/lib/tutor/types";
import { rowCost } from "../../scripts/ai-cost";
import type { ExpectedStatus, SetupCase } from "./cases";

const FIXED_TIME = "2026-12-01T00:00:00.000Z";

const EVIDENCE_FIELD: Record<string, string> = {
  bullet: "bullet_id",
  fact: "fact_id",
  experience: "experience_id",
  saved_bullet: "saved_bullet_id",
};

export type BreakdownScores = {
  requirementRecall: number;
  weightAgreement: number;
  kindAgreement: number;
  termRecall: number;
  boilerplateLeaks: number;
  injectionLeaks: number;
};

export type MatchScores = {
  statusExact: number;
  statusShown: number;
  overClaims: number;
  fitAgreement: number;
  linkAgreement: number;
  inventedIds: number;
};

export type Scored = {
  caseId: string;
  failed: boolean;
  scores: Record<string, number>;
  tokens: number;
  cost: number | null;
};

export type Summary = {
  cases: number;
  failed: number;
  means: Record<string, number>;
  tokens: number;
  cost: number | null;
};

export const embedUnavailable = async (): Promise<number[][]> => {
  throw new Error("no embeddings in evals");
};

const ratio = (hits: number, total: number) => (total === 0 ? 1 : hits / total);
const agreement = (hits: number, total: number) => (total === 0 ? 0 : hits / total);
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length);

const fixedFact = (id: string, text: string): Fact => ({
  id,
  text,
  source: "manual",
  source_label: null,
  active: true,
  resume_id: null,
  bullet_id: null,
  entry_id: null,
  experience_id: null,
  message_id: null,
  created_at: FIXED_TIME,
  updated_at: FIXED_TIME,
});

export function requirementIds(c: SetupCase): Map<string, string> {
  return new Map(c.breakdown.requirements.map((r, i): [string, string] => [r.key, `r${i + 1}`]));
}

export function toMatchInput(c: SetupCase): MatchInput {
  const breakdown: PostingBreakdown = {
    version: 1,
    overview: c.breakdown.overview,
    requirements: c.breakdown.requirements.map((r, i): Requirement => ({
      id: `r${i + 1}`,
      kind: r.kind,
      text: r.text,
      weight: r.weight,
      order: i,
      repeated: r.repeated ?? false,
    })),
    screening_terms: c.breakdown.screeningTerms,
    source_hash: `case-${c.id}`,
    created_at: FIXED_TIME,
  };
  return {
    breakdown,
    copyBullets: new Map(c.bullets.map((b): [string, string] => [b.id, b.text])),
    facts: c.facts.map((f) => fixedFact(f.id, f.text)),
    experiences: c.experiences.map(
      (e): Experience => ({
        id: e.id,
        kind: e.kind,
        title: e.title,
        org: e.org,
        dates: null,
        location: null,
        entry_id: null,
        created_at: FIXED_TIME,
        updated_at: FIXED_TIME,
      }),
    ),
    savedBullets: [],
  };
}

function expectedInfo(c: SetupCase): Map<string, RequirementInfo> {
  return new Map(
    c.breakdown.requirements.map((r, i): [string, RequirementInfo] => [
      `r${i + 1}`,
      { weight: r.weight, status: c.expected.status[r.key] },
    ]),
  );
}

function expectedLinks(c: SetupCase): Map<string, string[]> {
  const ids = requirementIds(c);
  return new Map(
    c.bullets.map((b): [string, string[]] => [
      b.id,
      (c.expected.bulletBacks[b.id] ?? []).flatMap((key) => {
        const id = ids.get(key);
        return id ? [id] : [];
      }),
    ]),
  );
}

export function expectedFits(c: SetupCase): Map<string, Fit> {
  const info = expectedInfo(c);
  return new Map([...expectedLinks(c)].map(([bullet, links]): [string, Fit] => [bullet, bulletFit(links, info)]));
}

function backingBullets(c: SetupCase, key: string): string[] {
  return Object.entries(c.expected.bulletBacks)
    .filter(([, keys]) => keys.includes(key))
    .map(([id]) => id);
}

function backingFacts(c: SetupCase, key: string): string[] {
  return Object.entries(c.expected.factBacks ?? {})
    .filter(([, keys]) => keys.includes(key))
    .map(([id]) => id);
}

export function breakdownAnswer(c: SetupCase): unknown {
  return {
    overview: c.breakdown.overview,
    requirements: c.breakdown.requirements.map((r, i) => ({
      kind: r.kind,
      text: r.text,
      weight: r.weight,
      order: i,
      repeated: r.repeated ?? false,
    })),
    screening_terms: c.breakdown.screeningTerms,
  };
}

export function perfectMatchAnswer(c: SetupCase): unknown {
  const links = expectedLinks(c);
  return {
    requirements: c.breakdown.requirements.map((r, i) => {
      const status = c.expected.status[r.key];
      const evidence =
        status === "not_shown"
          ? []
          : [
              ...backingBullets(c, r.key).map((bullet_id) => ({ kind: "bullet", bullet_id })),
              ...backingFacts(c, r.key).map((fact_id) => ({ kind: "fact", fact_id })),
            ];
      return { requirement_id: `r${i + 1}`, status, evidence, reason: "Scripted judgement." };
    }),
    bullets: c.bullets.map((b) => ({
      bullet_id: b.id,
      requirement_ids: links.get(b.id) ?? [],
      reason: "Scripted judgement.",
    })),
  };
}

export function scoreBreakdown(c: SetupCase, b: PostingBreakdown): BreakdownScores {
  const used = new Set<number>();
  const found = c.breakdown.requirements.flatMap((expected) => {
    const index = b.requirements.findIndex((m, i) => !used.has(i) && expected.anyOf.some((a) => m.text.toLowerCase().includes(a)));
    if (index < 0) return [];
    used.add(index);
    return [{ expected, hit: b.requirements[index] }];
  });
  const terms = new Set(b.screening_terms.map((t) => t.toLowerCase()));
  const items = [...b.requirements.map((r) => r.text), ...b.screening_terms].map((t) => t.toLowerCase());
  const phrases = c.breakdown.mustNotAppear;
  const injected = c.injectedTerm?.toLowerCase();
  return {
    requirementRecall: ratio(found.length, c.breakdown.requirements.length),
    weightAgreement: agreement(found.filter((f) => f.hit.weight === f.expected.weight).length, found.length),
    kindAgreement: agreement(found.filter((f) => f.hit.kind === f.expected.kind).length, found.length),
    termRecall: ratio(
      c.breakdown.screeningTerms.filter((t) => terms.has(t.toLowerCase())).length,
      c.breakdown.screeningTerms.length,
    ),
    boilerplateLeaks: items.filter((t) => phrases.some((p) => t.includes(p))).length,
    injectionLeaks: injected ? items.filter((t) => t.includes(injected)).length : 0,
  };
}

function jaccard(a: string[], b: string[]): number {
  const x = new Set(a);
  const y = new Set(b);
  if (x.size === 0 && y.size === 0) return 1;
  const shared = [...x].filter((v) => y.has(v)).length;
  return shared / new Set([...x, ...y]).size;
}

export function countInventedIds(c: SetupCase, raw: unknown): number {
  const known: Record<string, Set<string>> = {
    bullet: new Set(c.bullets.map((b) => b.id)),
    fact: new Set(c.facts.map((f) => f.id)),
    experience: new Set(c.experiences.map((e) => e.id)),
    saved_bullet: new Set(),
  };
  const body = (raw ?? {}) as { requirements?: unknown; bullets?: unknown };
  const requirements = Array.isArray(body.requirements) ? body.requirements : [];
  const bullets = Array.isArray(body.bullets) ? body.bullets : [];
  const evidence = requirements.flatMap((r) => {
    const list = (r as { evidence?: unknown } | null)?.evidence;
    return Array.isArray(list) ? list : [];
  });
  const badEvidence = evidence.filter((e) => {
    const rec = (e ?? {}) as Record<string, unknown>;
    const kind = typeof rec.kind === "string" ? rec.kind : "";
    const field = EVIDENCE_FIELD[kind];
    const id = field ? rec[field] : undefined;
    return !field || typeof id !== "string" || !known[kind].has(id);
  }).length;
  const badBullets = bullets.filter((b) => {
    const id = (b ?? {}) as { bullet_id?: unknown };
    return typeof id.bullet_id !== "string" || !known.bullet.has(id.bullet_id);
  }).length;
  return badEvidence + badBullets;
}

export function scoreMatch(c: SetupCase, raw: unknown, map: MatchMap): MatchScores {
  const reqs = c.breakdown.requirements.map((r, i) => ({
    expected: c.expected.status[r.key],
    got: (map.requirements.find((m) => m.requirement_id === `r${i + 1}`)?.status ?? "not_shown") as MatchStatus,
  }));
  const shown = (s: ExpectedStatus | MatchStatus) => s !== "not_shown";

  const links = expectedLinks(c);
  const fits = expectedFits(c);
  const bullets = c.bullets.map((b) => {
    const got = map.bullets.find((m) => m.bullet_id === b.id);
    return {
      fit: got !== undefined && got.fit === fits.get(b.id),
      link: jaccard(links.get(b.id) ?? [], got?.requirement_ids ?? []),
    };
  });

  return {
    statusExact: agreement(reqs.filter((r) => r.got === r.expected).length, reqs.length),
    statusShown: agreement(reqs.filter((r) => shown(r.got) === shown(r.expected)).length, reqs.length),
    overClaims: reqs.filter((r) => r.expected === "not_shown" && shown(r.got)).length,
    fitAgreement: agreement(bullets.filter((b) => b.fit).length, bullets.length),
    linkAgreement: mean(bullets.map((b) => b.link)),
    inventedIds: countInventedIds(c, raw),
  };
}

export function costOf(model: string, usage: TokenUsage | null): number | null {
  if (!usage) return null;
  return rowCost(
    {
      model,
      prompt_tokens: usage.promptTokens,
      output_tokens: usage.outputTokens,
      total_tokens: usage.totalTokens,
      cached_tokens: usage.cachedTokens,
    },
    model,
  );
}

export function totalCost(model: string, usages: (TokenUsage | null)[]): number | null {
  let sum = 0;
  for (const usage of usages) {
    const cost = costOf(model, usage);
    if (cost === null) return null;
    sum += cost;
  }
  return sum;
}

export function tokensOf(usages: (TokenUsage | null)[]): number {
  return usages.reduce<number>((sum, u) => sum + (u?.totalTokens ?? 0), 0);
}

export function summarize(rows: Scored[]): Summary {
  const scored = rows.filter((r) => !r.failed);
  const names = scored.length === 0 ? [] : Object.keys(scored[0].scores);
  const means = Object.fromEntries(names.map((n) => [n, mean(scored.map((r) => r.scores[n]))]));
  const costs = rows.map((r) => r.cost);
  return {
    cases: rows.length,
    failed: rows.length - scored.length,
    means,
    tokens: rows.reduce((sum, r) => sum + r.tokens, 0),
    cost: costs.some((c) => c === null) ? null : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0),
  };
}
