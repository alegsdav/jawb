import type { PostingBreakdown } from "./posting/breakdown";
import type { MatchMap } from "./posting/match";

export const TOP_MATCH_COUNT = 4;
export const TOP_MATCH_EVIDENCE = 2;

export type TopMatch = { requirement: string; evidence: string[] };

const statusRank = (status: string | undefined) => (status === "matched" ? 0 : status === "partial" ? 1 : 2);
const weightRank = (weight: string) => (weight === "must" ? 0 : 1);

export function topMatches(
  breakdown: PostingBreakdown | null | undefined,
  match: MatchMap | null | undefined,
  bulletText: Map<string, string>,
  factText: Map<string, string>,
): TopMatch[] {
  if (!breakdown || !match) return [];
  const byRequirement = new Map(match.requirements.map((r) => [r.requirement_id, r]));
  const candidates = breakdown.requirements
    .map((requirement, index) => ({ requirement, index, status: byRequirement.get(requirement.id) }))
    .filter((c) => c.status?.status === "matched" || c.status?.status === "partial")
    .sort(
      (a, b) =>
        statusRank(a.status?.status) - statusRank(b.status?.status) ||
        weightRank(a.requirement.weight) - weightRank(b.requirement.weight) ||
        a.index - b.index,
    );
  const out: TopMatch[] = [];
  for (const { requirement, status } of candidates) {
    if (out.length === TOP_MATCH_COUNT) break;
    const evidence: string[] = [];
    for (const e of status?.evidence ?? []) {
      if (evidence.length === TOP_MATCH_EVIDENCE) break;
      const text =
        e.kind === "bullet" ? bulletText.get(e.bullet_id) : e.kind === "fact" ? factText.get(e.fact_id) : undefined;
      if (text?.trim()) evidence.push(text.trim());
    }
    if (evidence.length) out.push({ requirement: requirement.text, evidence });
  }
  return out;
}
