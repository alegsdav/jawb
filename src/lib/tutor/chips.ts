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

const SELECTED: ChipId[] = ["deeper", "hit_harder", "keep", "numbers"];
const THIN: ChipId[] = ["forgotten", "thin", "new_entry", "top3"];
const DEFAULT: ChipId[] = ["top3", "numbers", "forgotten", "hit_harder"];

export function pickChips(ctx: ChipContext): ChipOption[] {
  const selected = !!ctx.selection && (!!ctx.selection.bullet_id || !!ctx.selection.entry_id);
  const thin = ctx.experienceCount < 2 || ctx.bulletCount < 6;
  let ids: ChipId[] = selected ? SELECTED : thin ? THIN : DEFAULT;
  if (ctx.pageCount > 1 && !ids.includes("cut")) ids = [...ids.slice(0, 3), "cut"];
  if (ctx.showAll) ids = [...ids, ...CHIP_IDS.filter((id) => !ids.includes(id))];
  return ids.map((id) => ({ id, label: CHIP_LABELS[id] }));
}

export function chipPrompt(id: ChipId): string {
  return CHIP_LABELS[id];
}

export type ChipRequest = { text: string; chip: ChipId; focus?: { bullet_id?: string; entry_id?: string } };

export function chipRequest(id: ChipId, focus?: { bullet_id?: string; entry_id?: string } | null): ChipRequest {
  const text = chipPrompt(id);
  return focus && (focus.bullet_id || focus.entry_id) ? { text, chip: id, focus: { ...focus } } : { text, chip: id };
}

export function openInTutorRequest(target: { title: string; entry_id: string | null }): {
  text: string;
  chip: ChipId;
  focus?: { entry_id: string };
} {
  const title = target.title.trim() || "this experience";
  const text = `Go deeper on ${title}`;
  return target.entry_id ? { text, chip: "deeper", focus: { entry_id: target.entry_id } } : { text, chip: "deeper" };
}
