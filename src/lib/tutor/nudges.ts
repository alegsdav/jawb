/**
 * Pure helpers for nudges, shared by the server (react.ts) and the client (TutorThread, About Me). Type-only imports: safe on both.
 */
import type { NudgeLevel } from "./config";
import type { ProposeEdit, TutorAction } from "./actions";

/** Every nudge action id starts with this, so a stored message can be recognised as a nudge without a schema change. */
export const NUDGE_ID_PREFIX = "nudge:";

/** The nudge's chip that applies its propose_edit (handled in the thread, never sent as a chat message). */
export const NUDGE_APPLY_CHIP = "Apply it";

/** Whether a message is a nudge: one of its stored actions carries the nudge id prefix. */
export function isNudgeParts(parts: ReadonlyArray<{ type: string }>): boolean {
  return parts.some((p) => {
    if (p.type !== "data-action") return false;
    const data = (p as { data?: unknown }).data;
    return typeof data === "object" && data !== null && typeof (data as { id?: unknown }).id === "string" && (data as { id: string }).id.startsWith(NUDGE_ID_PREFIX);
  });
}

/** The propose_edit action in a message's parts (a nudge's own edit), or null. */
export function findProposeEdit(parts: ReadonlyArray<{ type: string }>): ProposeEdit | null {
  for (const p of parts) {
    if (p.type !== "data-action") continue;
    const action = (p as { data?: { action?: TutorAction } }).data?.action;
    if (action?.type === "propose_edit") return action;
  }
  return null;
}

/**
 * What a chip does. On a nudge, "Apply it" applies the nudge's own edit (`apply`), or does nothing when the nudge has no
 * edit (`none`). Every other chip is sent as the student's chat message (`send`).
 */
export type ChipOutcome = { kind: "apply"; edit: ProposeEdit } | { kind: "send"; text: string } | { kind: "none" };

/** The outcome of a chip on a nudge's question. `nudgeEdit` is the nudge's propose_edit, or null when it has none. */
export function nudgeChipOutcome(chip: string, nudgeEdit: ProposeEdit | null): ChipOutcome {
  if (chip === NUDGE_APPLY_CHIP) return nudgeEdit ? { kind: "apply", edit: nudgeEdit } : { kind: "none" };
  return { kind: "send", text: chip };
}

export const NUDGE_LEVELS: readonly NudgeLevel[] = ["on", "low", "off"];

/**
 * The nudge level a loaded memory stores (`profile.settings.nudges`; "on" when unset or not a level). Null when the
 * memory isn't loaded yet, so the control shows no level rather than a default it may not have.
 */
export function nudgeLevelOf(memory: { profile: { settings?: { nudges?: unknown } } } | null | undefined): NudgeLevel | null {
  if (!memory) return null;
  const level = memory.profile.settings?.nudges;
  return NUDGE_LEVELS.includes(level as NudgeLevel) ? (level as NudgeLevel) : "on";
}

/** The next level down for the "Fewer nudges" link: on, then low, then off (off stays off). */
export function nextFewerNudges(level: NudgeLevel): NudgeLevel {
  return level === "on" ? "low" : "off";
}

/** Event fired on window when the nudge level is saved, so an About Me that is already mounted follows the change. */
export const NUDGES_CHANGED_EVENT = "tutor:nudges-changed";

/** A memory with its nudge level set to `level` (the other settings and the rest of the memory kept). */
export function withNudgeLevel<M extends { profile: { settings: object } }>(memory: M, level: NudgeLevel): M {
  return { ...memory, profile: { ...memory.profile, settings: { ...memory.profile.settings, nudges: level } } };
}
