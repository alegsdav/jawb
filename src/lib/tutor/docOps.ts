/**
 * Structural edits to the master resume (v2.5 §2): the pure operations behind the tutor's add/replace/remove/move
 * entry, bullet and entry-detail actions, and the About Me library moves that go with them.
 *
 * Step 0 ships the types and signatures only. Workstream A fills in the bodies. Every function is pure: it takes the
 * resume and returns a new one; the caller (the resume page's DocBridge) applies it as one undoable document step.
 */
import type { StructuralAction } from "./actions";
import type { Experience, SavedBullet } from "./types";
import type { Resume } from "../types";
import type { DocBlock } from "../doc/types";

/** What the library knows when an operation runs: the student's experiences and saved bullets. */
export type DocOpContext = {
  experiences: Experience[];
  savedBullets: SavedBullet[];
};

/**
 * A change to About Me that goes with a document change (decision 2: nothing is lost). Each one maps to one memory
 * op, so the server records the membership; the text of a bullet moves with it.
 *
 *   - experience.offResume: an entry left the resume; its experience is kept, and its bullets become saved bullets
 *     (`bullets` is their text, in order).
 *   - experience.toResume: an experience went onto the resume at `entry_id` (a new entry, or a clone of one).
 *   - bullet.toResume: a saved bullet was put on the resume as `bullet_id` under `entry_id`.
 *   - bullet.offResume: a resume bullet left the resume and was kept as a saved bullet of `experience_id`.
 */
export type LibraryUpdate =
  | { op: "experience.offResume"; experience_id: string; bullets: string[] }
  | { op: "experience.toResume"; experience_id: string; entry_id: string }
  | { op: "bullet.toResume"; saved_bullet_id: string; entry_id: string; bullet_id: string }
  | { op: "bullet.offResume"; bullet_id: string; experience_id: string; text: string };

/** The result of one structural operation. `inserted` and `removed` are paragraph ids (paragraphs of the new/old document). */
export type DocOpResult = {
  resume: Resume;
  inserted: string[];
  removed: string[];
  library: LibraryUpdate[];
};

/**
 * The paragraphs of an entry, cloned from an existing entry in a section so a new one has the same look (decision 3):
 * same paragraph structure, marks, tab stops and right-aligned dates. Ids are fresh; the text is the template's, for
 * the caller to replace with placeholders. Empty when the section has no entry to copy.
 */
export type EntryTemplate = { blocks: DocBlock[] };

/**
 * Applies one structural action to the resume and reports what changed and what About Me must follow.
 *
 * Rules the bodies implement (see docs/specs/tutor-v2.5.md §1):
 *   - add_entry, replace_entry, remove_entry, move_entry: whole entries; a removed entry's experience is kept and its
 *     bullets become saved bullets (library: experience.offResume). replace_entry also brings the new experience on.
 *   - add_bullet, remove_bullet, reorder_bullets, edit_entry: bullets and entry details. A removed bullet goes to the
 *     library (bullet.offResume).
 *   - The action must already be valid for this resume (validateAction); an id not on the resume throws.
 */
export function applyDocOp(resume: Resume, action: StructuralAction, ctx: DocOpContext): DocOpResult {
  void resume;
  void action;
  void ctx;
  throw new Error("not implemented: workstream A");
}

/**
 * The paragraphs of an entry to clone into `section_id`, taken from an existing entry in that section (EntryTemplate).
 * Used by add_entry and replace_entry so a new entry matches its neighbours.
 */
export function cloneEntryTemplate(resume: Resume, section_id: string): EntryTemplate {
  void resume;
  void section_id;
  throw new Error("not implemented: workstream A");
}
