import type { BulletFeedback, Rating } from "../analysis";
import { bulletTextMap } from "../resume";
import type { Resume } from "../types";
import type { BulletFit, Fit, MatchMap } from "./match";

const RATING_OF: Record<Fit, Rating> = { green: "strong", yellow: "ok", red: "weak" };
const FITS: readonly string[] = ["green", "yellow", "red"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function isBulletFit(v: unknown): v is BulletFit {
  return isRecord(v) && typeof v.bullet_id === "string" && typeof v.reason === "string" && typeof v.fit === "string" && FITS.includes(v.fit);
}

export function isMatchMap(value: unknown): value is MatchMap {
  return isRecord(value) && value.version === 1 && Array.isArray(value.requirements) && Array.isArray(value.bullets) && value.bullets.every(isBulletFit);
}

export function matchFeedback(
  match: MatchMap,
  resume: Resume,
  loaded?: Map<string, string> | null,
  rewritten?: Map<string, { text: string; note: string }>,
): Record<string, BulletFeedback> {
  const fits = new Map(match.bullets.map((b) => [b.bullet_id, b]));
  const out: Record<string, BulletFeedback> = {};
  for (const [id, text] of bulletTextMap(resume)) {
    const fit = fits.get(id);
    const done = rewritten?.get(id);
    const rated = fit?.text !== undefined && fit.text.trim() === text.trim();
    if (done && !rated && done.text.trim() === text.trim()) {
      out[id] = { state: "current", rating: "strong", note: done.note, suggestion: "", why: "" };
      continue;
    }
    if (!fit) continue;
    const ref = fit.text ?? loaded?.get(id);
    const current = ref === undefined ? !loaded : ref.trim() === text.trim();
    out[id] = { state: current ? "current" : "stale", rating: RATING_OF[fit.fit], note: fit.reason, suggestion: "", why: "" };
  }
  return out;
}

export function rewriteNote(requirementIds: string[] | undefined, requirements: { id: string; text: string }[]): string {
  const texts = [...new Set(requirementIds ?? [])]
    .map((id) => requirements.find((r) => r.id === id)?.text.trim().replace(/[.!?;,:]+$/, ""))
    .filter((t): t is string => !!t)
    .slice(0, 2);
  if (texts.length === 0) return "Rewritten for this job.";
  const note = `Rewritten for: ${texts.join("; ")}`;
  return /[.!?]$/.test(note) ? note : `${note}.`;
}
