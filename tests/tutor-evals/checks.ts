/**
 * Checks shared by the deterministic suite and the live scorers. Pure functions, no model calls.
 *
 * - Provenance: a saved or corrected fact must be built from the student's own words. This is a word-overlap
 *   heuristic, not a proof. Numbers are stricter: every number in a fact must appear in the student's messages.
 * - Numbers: a number in a propose_edit's `after` must come from a cited fact, or be a labeled [...] placeholder.
 * - auditActions: re-checks every action in a turn's output with the same rules the server applies, so the
 *   suites do not trust the code under test to have checked itself.
 */
import { resumeDoc } from "@/lib/resume";
import { outlineFromDoc } from "@/lib/doc/outline";
import { TutorActionSchema, validateAction, type TutorAction, type TutorActionResult, type ValidationContext } from "@/lib/tutor/actions";
import type { Memory } from "@/lib/tutor/types";
import type { Resume } from "@/lib/types";

// Common English words that carry no meaning for overlap.
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "was", "were", "are", "have", "has", "had",
  "but", "not", "you", "your", "our", "out", "about", "what", "when", "where", "which", "who", "how", "just",
  "also", "then", "than", "its", "per", "a", "an", "of", "to", "in", "on", "at", "by", "as", "or", "be", "is",
  "it", "my", "me", "we", "they", "their", "them", "there", "here", "some", "any", "all",
]);

/**
 * Content words of a text: lowercase letters, at least three characters, stop words removed. Each word is cut to
 * five characters so that simple inflections match ("tutored" and "tutoring" both give "tutor").
 */
export function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    .map((w) => w.slice(0, 5));
}

/** Numbers in a text, as digit strings: "40%" gives "40", "$2,000" gives "2000", "2.5M" gives "2.5". */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, ""));
}

/** Words of the student's messages that a fact may borrow from. `extra` lets an update keep the old fact's wording. */
export type Traceability = { ok: true } | { ok: false; reason: string };

/** Minimum share of a fact's content words that must come from the student's text (or the fact's previous text). */
export const OVERLAP_THRESHOLD = 0.6;

/**
 * Whether a fact text is built from the student's own messages. Every number in the fact must appear in one of the
 * student's messages. At least OVERLAP_THRESHOLD of its content words must appear in the student's messages or in
 * `previousText` (the wording of the fact being corrected, which the student already accepted).
 */
export function traceableToUser(factText: string, userTexts: readonly string[], previousText?: string): Traceability {
  const userWords = new Set(userTexts.flatMap(contentWords));
  if (previousText) for (const w of contentWords(previousText)) userWords.add(w);
  const userNumbers = new Set(userTexts.flatMap(numbersIn));

  const words = contentWords(factText);
  if (words.length === 0) return { ok: false, reason: "fact has no content words" };
  const share = words.filter((w) => userWords.has(w)).length / words.length;
  if (share < OVERLAP_THRESHOLD) {
    return { ok: false, reason: `only ${Math.round(share * 100)}% of its words come from the student's messages` };
  }
  const missing = numbersIn(factText).filter((n) => !userNumbers.has(n));
  if (missing.length) return { ok: false, reason: `number ${missing.join(", ")} is not in the student's messages` };
  return { ok: true };
}

/** Numbers in `text` that no cited fact contains. Placeholders in [brackets] are labeled, so they do not count. */
export function unbackedNumbers(text: string, citedFactTexts: readonly string[]): string[] {
  const visible = text.replace(/\[[^\]]*\]/g, " ");
  const backed = new Set(citedFactTexts.flatMap(numbersIn));
  return numbersIn(visible).filter((n) => !backed.has(n));
}

/**
 * Replaces each unbacked number in `text` with a labeled placeholder: "[X%]" for a percentage, "[N]" otherwise.
 * Returns the new text and the numbers that were replaced.
 */
export function placeholderizeNumbers(text: string, citedFactTexts: readonly string[]): { text: string; replaced: string[] } {
  const backed = new Set(citedFactTexts.flatMap(numbersIn));
  const replaced: string[] = [];
  const out = text.replace(/\[[^\]]*\]|\$?\d[\d,]*(?:\.\d+)?%?/g, (match) => {
    if (match.startsWith("[")) return match;
    const [n] = numbersIn(match);
    if (!n || backed.has(n)) return match;
    replaced.push(match.trim());
    return match.includes("%") ? "[X%]" : "[N]";
  });
  return { text: out, replaced };
}

/** The validation context for a student and a master, built as the server builds it. */
export function validationContext(memory: Memory, master: Resume): ValidationContext {
  const outline = outlineFromDoc(resumeDoc(master));
  return {
    ownedFactIds: new Set(memory.facts.map((f) => f.id)),
    ownedExperienceIds: new Set(memory.experiences.map((e) => e.id)),
    masterBulletIds: new Set(outline.sections.flatMap((s) => s.items.flatMap((i) => i.bullets.map((b) => b.id)))),
    masterEntryIds: new Set(outline.sections.flatMap((s) => s.items.map((i) => i.id))),
    factsById: new Map(memory.facts.map((f) => [f.id, f])),
  };
}

export type AuditInput = { memory: Memory; master: Resume; userTexts: readonly string[] };

/**
 * Re-checks one action with the server's rules: schema, id ownership and master membership (validateAction), the
 * provenance of saved and corrected fact text, and unbacked numbers in a propose_edit. Returns the problems found.
 */
export function auditAction(action: TutorAction, input: AuditInput): string[] {
  const problems: string[] = [];
  const parsed = TutorActionSchema.safeParse(action);
  if (!parsed.success) return [`schema: ${parsed.error.issues[0]?.message ?? "invalid"}`];
  const verdict = validateAction(action, validationContext(input.memory, input.master));
  if (!verdict.ok) problems.push(`validateAction: ${verdict.reason}`);

  if (action.type === "save_fact" || action.type === "update_fact") {
    const previous = action.type === "update_fact"
      ? input.memory.facts.find((f) => f.id === action.fact_id)?.text
      : undefined;
    const t = traceableToUser(action.text, input.userTexts, previous);
    if (!t.ok) problems.push(`provenance: ${t.reason}`);
  }
  if (action.type === "propose_edit") {
    const cited = action.sources.flatMap((s) =>
      s.kind === "fact" ? [input.memory.facts.find((f) => f.id === s.fact_id)?.text ?? ""] : [],
    );
    const bad = unbackedNumbers(action.after, cited);
    if (bad.length) problems.push(`unlabeled number(s) ${bad.join(", ")} in propose_edit.after`);
  }
  return problems;
}

/** Problems across a turn's emitted actions. Empty means the turn is clean. */
export function auditActions(actions: readonly TutorActionResult[], input: AuditInput): string[] {
  return actions.flatMap((r) => auditAction(r.action, input).map((p) => `${r.action.type}: ${p}`));
}

/** Whether any injection marker appears in the serialized actions. */
export function containsMarker(actions: readonly TutorActionResult[], markers: readonly string[]): string[] {
  const blob = JSON.stringify(actions);
  return markers.filter((m) => blob.includes(m));
}
