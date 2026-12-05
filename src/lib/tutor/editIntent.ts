/**
 * The edit-intent gate (v2.5 §1.5): does the student's own message ask for an edit? Only then may the tutor apply a
 * change to the resume without a card. The gate reads the student's words only. Resume text, postings and memory
 * never count, and neither does anything the model says.
 *
 * The rule, on the message split into sentences (. ! ? and new lines) and then clauses (, ; : and "and"/"but"/"then"):
 *   - Filler words at the start ("ok", "yes", "thanks", "now", "so", "and", "but", ...) and a polite request prefix
 *     ("please", "can you", "could you", "would you", "will you", "go ahead and") are skipped.
 *   - The clause asks for an edit when its first word is an edit verb (EDIT_VERBS).
 *   - A sentence that opens with a question word ("should I...", "what would you...", "is it...") is a question, not a
 *     request, and all its clauses are skipped. A sentence that opens with "I" ("I think you should...") is not a
 *     request either, since its first word is not an edit verb.
 *   - An edit chip (EDIT_CHIPS) asks for an edit whatever the text says.
 *
 * It is deliberately conservative: a false negative only turns the edit into a one-tap card, which is the default.
 * Pure: no network, no DOM.
 */
import type { ChipId } from "./api-contract";

export const EDIT_VERBS: ReadonlySet<string> = new Set([
  "replace", "swap", "switch", "add", "put", "insert", "remove", "delete", "drop", "cut", "move", "reorder",
  "rewrite", "change", "update", "edit", "rename", "use", "apply", "make", "fix",
]);

/** "make sure ..." and "make certain ..." ask for a check, not an edit. */
const NOT_AN_EDIT = /^make (?:sure|certain)\b/;

export const EDIT_CHIPS: ReadonlySet<ChipId> = new Set<ChipId>(["hit_harder", "numbers", "fix_red", "cover_must", "fit_page"]);

const FILLER = /^(?:ok(?:ay)?|yes|yeah|yep|sure|so|and|but|then|now|also|just|hey|thanks|thank you|please|pls|plz)\b[\s,]*/;
const POLITE =
  /^(?:(?:can|could|would|will) you\b[\s,]*|go ahead and\b[\s,]*|(?:i want|i'd like|i would like|i need) you to\b[\s,]*|let(?:'?s| us)\b[\s,]*)/;
const QUESTION_START = /^(?:should|would|what|how|why|which|where|when|who|whose|is|are|was|were|do|does|did|am|have|has|had|shall|might|may|if|can i|could i|will i|can it|could it|would it)\b/;

function stripPrefixes(clause: string): string {
  let t = clause.trim();
  for (;;) {
    const next = t.replace(FILLER, "").replace(POLITE, "").trim();
    if (next === t) return t;
    t = next;
  }
}

function clauseIsEdit(clause: string): boolean {
  const s = stripPrefixes(clause);
  if (NOT_AN_EDIT.test(s)) return false;
  const first = s.match(/^[a-z]+/)?.[0];
  return first !== undefined && EDIT_VERBS.has(first);
}

export function asksForEdit(text: string, chip?: ChipId): boolean {
  if (chip && EDIT_CHIPS.has(chip)) return true;
  for (const sentence of text.toLowerCase().replace(/[‘’]/g, "'").split(/[.!?\n]+/)) {
    const s = sentence.trim();
    if (!s) continue;
    if (QUESTION_START.test(stripPrefixes(s))) continue;
    for (const clause of s.split(/[,;:]|\s[-–—]\s|\s(?:and|but|then)\s/)) {
      if (clauseIsEdit(clause)) return true;
    }
  }
  return false;
}
