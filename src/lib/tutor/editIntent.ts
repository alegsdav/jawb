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

/** The imperative verbs that ask for an edit (spec v2.5 §1.5). */
export const EDIT_VERBS: ReadonlySet<string> = new Set([
  "replace", "swap", "switch", "add", "put", "insert", "remove", "delete", "drop", "cut", "move", "reorder",
  "rewrite", "change", "update", "edit", "rename", "use", "apply",
]);

/** The quick-reply chips that are edit actions: each asks the tutor to propose a change to a bullet. */
export const EDIT_CHIPS: ReadonlySet<ChipId> = new Set<ChipId>(["hit_harder", "numbers"]);

/** Filler words the message may open with before the request. */
const FILLER = /^(?:ok(?:ay)?|yes|yeah|yep|sure|so|and|but|then|now|also|just|hey|thanks|thank you|please|pls|plz)\b[\s,]*/;
/** A polite request prefix: "can you", "could you", "would you", "will you", "go ahead and". */
const POLITE = /^(?:(?:can|could|would|will) you\b[\s,]*|go ahead and\b[\s,]*)/;
/** A sentence that opens with a question word is a question, unless it is a polite request ("would you ..."). */
const QUESTION_START = /^(?:should|would|what|how|why|which|where|when|who|whose|is|are|was|were|do|does|did|am|have|has|had|shall|might|may|if|can i|could i|will i|can it|could it|would it)\b/;

/** Removes filler and polite prefixes, repeatedly, from the start of a lowercased clause. */
function stripPrefixes(clause: string): string {
  let t = clause.trim();
  for (;;) {
    const next = t.replace(FILLER, "").replace(POLITE, "").trim();
    if (next === t) return t;
    t = next;
  }
}

/** The first word of a lowercased clause, if it is an edit verb. */
function clauseIsEdit(clause: string): boolean {
  const first = stripPrefixes(clause).match(/^[a-z]+/)?.[0];
  return first !== undefined && EDIT_VERBS.has(first);
}

/** Whether the student's message (and optionally the chip they tapped) asks the tutor to edit the resume. */
export function asksForEdit(text: string, chip?: ChipId): boolean {
  if (chip && EDIT_CHIPS.has(chip)) return true;
  for (const sentence of text.toLowerCase().split(/[.!?\n]+/)) {
    const s = sentence.trim();
    if (!s) continue;
    // stripPrefixes has already removed a polite request ("would you ..."), so a question word here is a real question.
    if (QUESTION_START.test(stripPrefixes(s))) continue;
    for (const clause of s.split(/[,;:]|\s[-–—]\s|\s(?:and|but|then)\s/)) {
      if (clauseIsEdit(clause)) return true;
    }
  }
  return false;
}
