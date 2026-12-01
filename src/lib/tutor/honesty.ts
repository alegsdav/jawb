/**
 * The tutor must not claim a save it did not make. Pure helpers, shared by the runtime (what the student sees and what
 * the model is told) and the tests.
 *
 *   - MEMORY_WRITE: the actions that write to the student's memory. Only these can be "Couldn't save"-ed.
 *   - plainSaveReason: a refused save's reason in plain English, for the chip.
 *   - claimsSave: whether a reply says it saved, added or remembered something. A first-person claim, or a claim about
 *     About Me or the experiences, counts. "You saved 400+ hours" in resume content does not.
 */
import type { MemoryWriteName, RejectedSave, TutorStoredAction } from "./types";

export const MEMORY_WRITE: ReadonlySet<string> = new Set<MemoryWriteName>([
  "save_fact",
  "update_fact",
  "link_fact",
  "create_experience",
  "set_goal",
]);

export const isMemoryWrite = (name: string): name is MemoryWriteName => MEMORY_WRITE.has(name);

/** A stored item that is a refused memory write (not an accepted action). Accepts any stored value, bare actions included. */
export function isRejectedSave(a: TutorStoredAction | object): a is RejectedSave {
  return typeof a === "object" && a !== null && "rejected" in a;
}

/** The line a reply gets when it claims a save that did not happen (appended to the stored reply and streamed). */
export const SAVE_CLAIM_NOTE = "(Nothing was saved this time — say it again and I'll add it, or add it yourself in About Me.)";

/** The fallback a refused save shows when the reason is not one we recognise. */
const GENERIC_REASON = "something about it didn't check out — try saying it again or add it in About Me";

/**
 * The validator's reason (or a store error) as one short plain-English phrase for the student. The raw reason names ids
 * and schema paths; the student needs to know only that it was not saved and what to do next.
 */
export function plainSaveReason(reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes("could not save") || r.includes("save failed")) return "the save failed on our side — try again in a moment";
  if (r.includes("from the student's words") || r.includes("not the student's words")) {
    return "it didn't match what you said closely enough — try saying it again or add it in About Me";
  }
  if (r.startsWith("schema:")) return "the details didn't come through clearly — try saying it again or add it in About Me";
  if (r.includes("not the student's") || r.includes("isn't in your") || r.includes("not on the master")) {
    return "it points at something that isn't in your About Me — add it in About Me instead";
  }
  return GENERIC_REASON;
}

/**
 * A first-person claim of a save ("I've added", "I'll remember", "I noted that"), or a claim that something was saved to
 * About Me or the experiences. "I've added a suggested version" is a suggestion, not a save, so it does not count.
 */
const CLAIMS: RegExp[] = [
  // "I've added / I added / I just saved / I have remembered", unless the sentence is about a suggestion.
  /\bI(?:'ve|\s+have)?(?:\s+just)?\s+(?:added|saved|remembered|noted|updated|recorded|logged)\b(?![^.!?\n]{0,40}?\b(?:suggest\w*|version|rewrite|example|option|draft|idea)\b)/i,
  /\bI(?:'ll|\s+will)\s+remember\b/i,
  /\bnoted\s+that\b/i,
  // "added / saved / remembered ... to (your) About Me / experience(s) / memory": the target makes it a save, not a resume edit.
  /\b(?:added|saved|noted|remembered|recorded)\b[^.!?\n]{0,60}?\b(?:to|in|on)\s+(?:your\s+)?(?:About\s+Me|experiences?|memory)\b/i,
];

export function claimsSave(text: string): boolean {
  return CLAIMS.some((re) => re.test(text));
}
