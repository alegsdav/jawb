import type { PostingBreakdown } from "../posting/breakdown";
import type { MatchMap } from "../posting/match";

export type JobPlan = { red: number; yellow: number; missingMust: number; missingNice: number; mustCovered: boolean };

export function jobPlan(t: { breakdown: PostingBreakdown | null; match: MatchMap | null }, onCopy?: Set<string>): JobPlan {
  const bullets = (t.match?.bullets ?? []).filter((b) => !onCopy || onCopy.has(b.bullet_id));
  const statusById = new Map((t.match?.requirements ?? []).map((r) => [r.requirement_id, r.status]));
  const requirements = t.breakdown?.requirements ?? [];
  const notShown = (id: string) => (statusById.get(id) ?? "not_shown") === "not_shown";
  const missing = requirements.filter((r) => notShown(r.id));
  const mustResponsibilities = requirements.filter((r) => r.weight === "must" && r.kind === "responsibility");
  return {
    red: bullets.filter((b) => b.fit === "red").length,
    yellow: bullets.filter((b) => b.fit === "yellow").length,
    missingMust: missing.filter((r) => r.weight === "must").length,
    missingNice: missing.filter((r) => r.weight === "nice").length,
    mustCovered: mustResponsibilities.length > 0 && mustResponsibilities.every((r) => !notShown(r.id)),
  };
}
