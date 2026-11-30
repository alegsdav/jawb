/**
 * Props between the master page and the tutor UI (spec §4.5). Types only: the page implements DocBridge,
 * the tutor components consume it.
 */
import type { ProposeEdit } from "../../lib/tutor/actions";
import type { ChipId } from "../../lib/tutor/api-contract";

/** What the tutor UI may do to the master document. */
export type DocBridge = {
  /** What the student has selected in the document. */
  selection: { bullet_id?: string; entry_id?: string } | null;
  bulletText(id: string): string | null;
  /** Shows the edit as a pending suggestion (tracked change). Nothing changes until the student accepts it. */
  applyEdit(edit: ProposeEdit, opts: { source: "edit" | "example" }): { ok: true } | { ok: false; error: string };
  /** Purple "discussing" marker and scroll to the target. null clears it. */
  focus(target: { bullet_id?: string; entry_id?: string } | null): void;
  pageCount: number;
};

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
};

/** A message the About Me tab asks the tutor to send. `key` is new per request, so the same text can be sent again. */
export type TutorRequest = {
  key: number;
  text: string;
  chip?: ChipId;
  focus?: { bullet_id?: string; entry_id?: string };
};
