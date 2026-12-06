import type { JobOnlyTutorAction, ProposeEdit, StructuralAction } from "../../lib/tutor/actions";
import type { ChipId } from "../../lib/tutor/api-contract";
import type { Resume } from "../../lib/types";

export type DocBridge = {
  selection: { bullet_id?: string; entry_id?: string } | null;
  bulletText(id: string): string | null;
  applyEdit(edit: ProposeEdit, opts: { source: "edit" | "example" }): { ok: true } | { ok: false; error: string };
  focus(target: { bullet_id?: string; entry_id?: string } | null, mode?: "mark" | "attach"): void;
  targetText?(target: { bullet_id?: string; entry_id?: string }): string | null;
  pageCount: number;
  pagesMeasured?: boolean;
  applyStructural(
    action: StructuralAction,
    opts: { auto: boolean },
  ): { ok: true; note: string; undo?: () => void | boolean; entry_id?: string } | { ok: false; error: string };
  applyJob?(
    action: JobOnlyTutorAction,
    opts: { auto: boolean },
  ): { ok: true; note: string; undo?: () => void | boolean } | { ok: false; error: string };
  flushSave?: () => Promise<void>;
  setLineText(paragraph_id: string, text: string): boolean;
  onResumeIds(): Set<string>;
};

export type { StructuralAction } from "../../lib/tutor/actions";

export type TutorTab = "tutor" | "about";

export type TutorPaneProps = {
  bridge: DocBridge;
  onTab(tab: TutorTab): void;
  tab: TutorTab;
};

/**
 * `title` and `entry_id` ride along with the id (the tutor's request needs them); `entry_id` is null when the experience
 * is not on the resume. This widens §4.5's `{ experience_id }` without changing what the id means.
 */
export type AboutMeProps = {
  onOpenInTutor(target: { experience_id: string; title: string; entry_id: string | null }): void;
  master?: Resume | null;
  onShowInResume?(target: { bullet_id?: string; entry_id?: string }): void;
};

/** A message the About Me tab asks the tutor to send. `key` is new per request, so the same text can be sent again. */
export type TutorRequest = {
  key: number;
  text: string;
  chip?: ChipId;
  focus?: { bullet_id?: string; entry_id?: string };
};
