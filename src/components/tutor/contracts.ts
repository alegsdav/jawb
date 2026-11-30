/**
 * Props between the master page and the tutor UI (spec §4.5). Types only: the page implements DocBridge,
 * the tutor components consume it.
 */
import type { ProposeEdit } from "../../lib/tutor/actions";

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

export type AboutMeProps = {
  onOpenInTutor(target: { experience_id: string }): void;
};
