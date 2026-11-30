/**
 * Quick-reply chips (spec §2): which chips the tutor offers for the current context, and the text a chip sends.
 * Pure: no React, no network. Tested in tests/tutor-chips.test.ts.
 */
import { CHIP_IDS, type ChipId } from "./api-contract";

export const CHIP_LABELS: Record<ChipId, string> = {
  forgotten: "Find experiences I'm forgetting",
  thin: "I don't have much experience",
  new_entry: "Add a new experience",
  numbers: "Add numbers to my bullets",
  no_metrics: "I don't have any metrics",
  hit_harder: "Make this bullet hit harder",
  deeper: "Go deeper on this experience",
  keep: "Is this worth keeping?",
  top3: "What are my top 3 fixes?",
  cut: "What should I cut to fit one page?",
  ai_sounding: "Does this sound AI-written?",
  brutal: "Be brutally honest",
};

export type ChipOption = { id: ChipId; label: string };

export type ChipContext = {
  selection: { bullet_id?: string; entry_id?: string } | null;
  experienceCount: number;
  bulletCount: number;
  pageCount: number;
  showAll: boolean;
};

/** A bullet or entry is selected in the document. */
const SELECTED: ChipId[] = ["deeper", "hit_harder", "keep", "numbers"];
/** The resume is thin: fewer than 2 experiences or fewer than 6 bullets. */
const THIN: ChipId[] = ["forgotten", "thin", "new_entry", "top3"];
/** Anything else. */
const DEFAULT: ChipId[] = ["top3", "numbers", "forgotten", "hit_harder"];

/** Chips shown in the bar: 3–4 picked for the context, plus every other chip under "Show all" (brutal included). */
export function pickChips(ctx: ChipContext): ChipOption[] {
  const selected = !!ctx.selection && (!!ctx.selection.bullet_id || !!ctx.selection.entry_id);
  const thin = ctx.experienceCount < 2 || ctx.bulletCount < 6;
  let ids: ChipId[] = selected ? SELECTED : thin ? THIN : DEFAULT;
  // Over one page: "cut" is offered, in place of the last picked chip.
  if (ctx.pageCount > 1 && !ids.includes("cut")) ids = [...ids.slice(0, 3), "cut"];
  if (ctx.showAll) ids = [...ids, ...CHIP_IDS.filter((id) => !ids.includes(id))];
  return ids.map((id) => ({ id, label: CHIP_LABELS[id] }));
}

/** The message a chip sends: shown as the student's own message in the thread. */
export function chipPrompt(id: ChipId): string {
  return CHIP_LABELS[id];
}

/** What one chip tap sends: its label as the message, its id as `chip`, and the focus it is about (if any). */
export type ChipRequest = { text: string; chip: ChipId; focus?: { bullet_id?: string; entry_id?: string } };

/**
 * The send a chip makes. Every chip id maps to one of these (tests check each id), so a tap always produces a request.
 * `focus` is the pane's current target; it is left out when there is none.
 */
export function chipRequest(id: ChipId, focus?: { bullet_id?: string; entry_id?: string } | null): ChipRequest {
  const text = chipPrompt(id);
  return focus && (focus.bullet_id || focus.entry_id) ? { text, chip: id, focus: { ...focus } } : { text, chip: id };
}

/**
 * The request the About Me tab's "Open in tutor" sends: "Go deeper on <title>" with the `deeper` chip, focused on the
 * experience's entry when it is on the resume (an entry_id). Experiences not on the resume get no focus.
 */
export function openInTutorRequest(target: { title: string; entry_id: string | null }): {
  text: string;
  chip: ChipId;
  focus?: { entry_id: string };
} {
  const title = target.title.trim() || "this experience";
  const text = `Go deeper on ${title}`;
  return target.entry_id ? { text, chip: "deeper", focus: { entry_id: target.entry_id } } : { text, chip: "deeper" };
}
