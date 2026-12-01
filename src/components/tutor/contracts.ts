/**
 * Props between the master page and the tutor UI (spec §4.5). Types only: the page implements DocBridge,
 * the tutor components consume it.
 */
import type { ProposeEdit, StructuralAction } from "../../lib/tutor/actions";
import type { ChipId } from "../../lib/tutor/api-contract";
import type { Resume } from "../../lib/types";

/** What the tutor UI may do to the master document. */
export type DocBridge = {
  /** What the student has selected in the document. */
  selection: { bullet_id?: string; entry_id?: string } | null;
  bulletText(id: string): string | null;
  /** Applies the edit to the document at once, as one undoable step (a rewrite, or a new bullet at the end of its entry). */
  applyEdit(edit: ProposeEdit, opts: { source: "edit" | "example" }): { ok: true } | { ok: false; error: string };
  /**
   * Purple "discussing" marker and scroll to the target. null clears the marker and the attachment (the pill's ×).
   * "attach" also makes the target the student's attached focus (a send that names it); "mark" (the default) moves
   * the marker only, which is what the tutor's own actions do.
   */
  focus(target: { bullet_id?: string; entry_id?: string } | null, mode?: "mark" | "attach"): void;
  /** Optional: the text of a bullet or entry, for the attached-focus pill. */
  targetText?(target: { bullet_id?: string; entry_id?: string }): string | null;
  pageCount: number;
  /**
   * v2.5 §1: applies a structural action (entry add/replace/remove/move, bullet add/remove/reorder, entry details) as one
   * undoable step. `auto` is true when the client applies it on arrival (the student asked for it in their message).
   * `note` is the chat line that describes what changed. `undo` (optional) takes that step back, the same undo the page's
   * toast uses; the chat row's Undo link calls it.
   */
  applyStructural(
    action: StructuralAction,
    opts: { auto: boolean },
  ): { ok: true; note: string; undo?: () => void; entry_id?: string } | { ok: false; error: string };
  /**
   * Optional (workstream B): writes any pending autosave now, so the next message reads the current resume. The tutor
   * waits for it with a 3 s timeout before sending.
   */
  flushSave?: () => Promise<void>;
  /** v2.5 §1.8: About Me edits a line of the resume in place (live). Returns false when the paragraph is not on the resume. */
  setLineText(paragraph_id: string, text: string): boolean;
  /** v2.5 §1.8: the paragraph ids currently on the resume, for the About Me membership dot. */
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
  /** The master resume as it is now (live): About Me lists its lines, read-only, under the folders they belong to. */
  master?: Resume | null;
  /**
   * "Edit in resume" on a resume line: the page shows it in the document. `bullet_id` for a bullet; otherwise `entry_id`
   * is the paragraph id of the entry (or header or skills line) the line belongs to.
   */
  onShowInResume?(target: { bullet_id?: string; entry_id?: string }): void;
};

/** A message the About Me tab asks the tutor to send. `key` is new per request, so the same text can be sent again. */
export type TutorRequest = {
  key: number;
  text: string;
  chip?: ChipId;
  focus?: { bullet_id?: string; entry_id?: string };
};
