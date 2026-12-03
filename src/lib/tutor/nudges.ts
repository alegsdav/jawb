import type { NudgeLevel } from "./config";
import type { ProposeEdit, TutorAction } from "./actions";

/** Every nudge action id starts with this, so a stored message can be recognised as a nudge without a schema change. */
export const NUDGE_ID_PREFIX = "nudge:";

export const NUDGE_APPLY_CHIP = "Apply it";

export function isNudgeParts(parts: ReadonlyArray<{ type: string }>): boolean {
  return parts.some((p) => {
    if (p.type !== "data-action") return false;
    const data = (p as { data?: unknown }).data;
    return typeof data === "object" && data !== null && typeof (data as { id?: unknown }).id === "string" && (data as { id: string }).id.startsWith(NUDGE_ID_PREFIX);
  });
}

export function findProposeEdit(parts: ReadonlyArray<{ type: string }>): ProposeEdit | null {
  for (const p of parts) {
    if (p.type !== "data-action") continue;
    const action = (p as { data?: { action?: TutorAction } }).data?.action;
    if (action?.type === "propose_edit") return action;
  }
  return null;
}

export type ChipOutcome = { kind: "apply"; edit: ProposeEdit } | { kind: "send"; text: string } | { kind: "none" };

export function nudgeChipOutcome(chip: string, nudgeEdit: ProposeEdit | null): ChipOutcome {
  if (chip === NUDGE_APPLY_CHIP) return nudgeEdit ? { kind: "apply", edit: nudgeEdit } : { kind: "none" };
  return { kind: "send", text: chip };
}

export const NUDGE_LEVELS: readonly NudgeLevel[] = ["on", "low", "off"];

export function nudgeLevelOf(memory: { profile: { settings?: { nudges?: unknown } } } | null | undefined): NudgeLevel | null {
  if (!memory) return null;
  const level = memory.profile.settings?.nudges;
  return NUDGE_LEVELS.includes(level as NudgeLevel) ? (level as NudgeLevel) : "on";
}

export function nextFewerNudges(level: NudgeLevel): NudgeLevel {
  return level === "on" ? "low" : "off";
}

export const NUDGES_CHANGED_EVENT = "tutor:nudges-changed";

export function withNudgeLevel<M extends { profile: { settings: object } }>(memory: M, level: NudgeLevel): M {
  return { ...memory, profile: { ...memory.profile, settings: { ...memory.profile.settings, nudges: level } } };
}
