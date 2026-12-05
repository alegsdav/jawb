import type { PostingBreakdown, Requirement } from "./breakdown";
import type { MatchMap, RequirementMatch } from "./match";

export type Coverage = { sentence: string; reasons: string[] };

const MAX_REASONS = 3;

const lead = (text: unknown) => {
  const trimmed = typeof text === "string" ? text.trim().replace(/[\s.,;:!?]+$/u, "") : "";
  if (!trimmed) return "A requirement";
  if (/^.[A-Z]/u.test(trimmed)) return trimmed;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
};

function sentence(core: Requirement[], missing: Requirement[]): string {
  const total = core.length;
  if (missing.length === 0) return total === 1 ? "You cover the core requirement." : `You cover all ${total} core requirements.`;
  if (total === 1) return `The core requirement isn't shown yet: ${lead(missing[0].text)}.`;
  const head = `You cover ${total - missing.length} of ${total} core requirements.`;
  const first = lead(missing[0].text);
  const rest = missing.length - 1;
  return rest === 0 ? `${head} ${first} isn't shown yet.` : `${head} ${first} and ${rest} more aren't shown yet.`;
}

export function coverageSummary(breakdown: PostingBreakdown | null, match: MatchMap | null): Coverage | null {
  if (!breakdown || !match || !Array.isArray(breakdown.requirements) || !Array.isArray(match.requirements)) return null;
  if (breakdown.requirements.length === 0) return null;
  const all = [...breakdown.requirements].sort((a, b) => a.order - b.order);
  const musts = all.filter((r) => r.weight === "must");
  const core = musts.length > 0 ? musts : all;
  const byId = new Map<string, RequirementMatch>(match.requirements.map((m) => [m.requirement_id, m]));
  const shown = (r: Requirement) => (byId.get(r.id)?.status ?? "not_shown") !== "not_shown";
  const missing = core.filter((r) => !shown(r));

  const coreIds = new Set(core.map((r) => r.id));
  const ordered = [...core, ...all.filter((r) => !coreIds.has(r.id))];
  const reasons: string[] = [];
  for (const r of ordered) {
    const m = byId.get(r.id);
    if (!m || m.status === "not_shown") continue;
    const reason = typeof m.reason === "string" ? m.reason.trim() : "";
    if (!reason || reasons.includes(reason)) continue;
    reasons.push(reason);
    if (reasons.length === MAX_REASONS) break;
  }

  return { sentence: sentence(core, missing), reasons };
}
