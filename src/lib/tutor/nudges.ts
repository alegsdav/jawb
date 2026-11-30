/**
 * Pure helpers for nudges, shared by the server (react.ts) and the client (TutorThread, About Me). Type-only imports: safe on both.
 */
import type { NudgeLevel } from "./config";

/** Every nudge action id starts with this, so a stored message can be recognised as a nudge without a schema change. */
export const NUDGE_ID_PREFIX = "nudge:";

/** Whether a message is a nudge: one of its stored actions carries the nudge id prefix. */
export function isNudgeParts(parts: ReadonlyArray<{ type: string }>): boolean {
  return parts.some((p) => {
    if (p.type !== "data-action") return false;
    const data = (p as { data?: unknown }).data;
    return typeof data === "object" && data !== null && typeof (data as { id?: unknown }).id === "string" && (data as { id: string }).id.startsWith(NUDGE_ID_PREFIX);
  });
}

/** The next level down for the "Fewer nudges" link: on, then low, then off (off stays off). */
export function nextFewerNudges(level: NudgeLevel): NudgeLevel {
  return level === "on" ? "low" : "off";
}
