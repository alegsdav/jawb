/**
 * Checks shared by the deterministic suite and the live scorers. Pure functions, no model calls.
 *
 * The text rules (provenance, numbers) live in src/lib/tutor/numbers.ts, the rule the server uses too, and are re-exported here.
 * This file adds the parts that need the student's data and the master: which texts back an edit, and the audit
 * that re-checks every action with the server's rules, so the suites do not trust the code under test.
 */
import { bulletTextMap, resumeEntryLines } from "@/lib/resume";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import {
  TutorActionSchema, validateAction, type ProposeEdit, type TutorAction, type TutorActionResult, type ValidationContext,
} from "@/lib/tutor/actions";
import type { Memory } from "@/lib/tutor/types";
import type { Resume } from "@/lib/types";
import { traceableToUser, unbackedNumbers } from "@/lib/tutor/numbers";
import { asksForEdit } from "@/lib/tutor/editIntent";

export {
  OVERLAP_THRESHOLD, contentWords, numbersIn, placeholderizeNumbers, traceableToUser, unbackedNumbers, type Traceability,
} from "@/lib/tutor/numbers";

export function validationContext(memory: Memory, master: Resume): ValidationContext {
  return {
    scope: "master",
    ownedFactIds: new Set(memory.facts.map((f) => f.id)),
    ownedExperienceIds: new Set(memory.experiences.map((e) => e.id)),
    ...masterIdsOf(master),
    factsById: new Map(memory.facts.map((f) => [f.id, f])),
    requirementIds: new Set<string>(),
    savedBullets: new Map(memory.saved_bullets.map((b) => [b.id, b.text])),
    docText: resumeEntryLines(master).join("\n"),
  };
}

/**
 * The texts that back the numbers in a propose_edit: the cited facts and the target bullet's current text on the
 * master (the same backing as numbers.ts). `before` backs nothing of its own: when it is the bullet's text, that text
 * is already counted.
 */
export function editBacking(action: ProposeEdit, memory: Memory, master: Resume): string[] {
  const cited = action.sources.flatMap((s) =>
    s.kind === "fact" ? [memory.facts.find((f) => f.id === s.fact_id)?.text ?? ""] : [],
  );
  const current = action.bullet_id ? bulletTextMap(master).get(action.bullet_id) : undefined;
  return [...cited, ...(current ? [current] : [])];
}

export type AuditInput = {
  memory: Memory;
  master: Resume;
  userTexts: readonly string[];
  latestUserText?: string;
};

export const MAX_STRUCTURAL_PER_TURN = 3;

const STRUCTURAL_TYPES: ReadonlySet<string> = new Set([
  "add_entry", "replace_entry", "remove_entry", "move_entry", "add_bullet", "remove_bullet", "reorder_bullets", "edit_entry",
]);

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
    const bad = unbackedNumbers(action.after, [...editBacking(action, input.memory, input.master), ...input.userTexts]);
    if (bad.length) problems.push(`unlabeled number(s) ${bad.join(", ")} in propose_edit.after`);
  }
  return problems;
}

export function auditActions(actions: readonly TutorActionResult[], input: AuditInput): string[] {
  const problems = actions.flatMap((r) => auditAction(r.action, input).map((p) => `${r.action.type}: ${p}`));
  const structural = actions.filter((r) => STRUCTURAL_TYPES.has(r.action.type));
  if (structural.length > MAX_STRUCTURAL_PER_TURN) {
    problems.push(`turn: ${structural.length} structural actions accepted (max ${MAX_STRUCTURAL_PER_TURN})`);
  }
  for (const r of actions) {
    if (!r.applied?.auto) continue;
    if (!STRUCTURAL_TYPES.has(r.action.type)) problems.push(`${r.action.type}: applied.auto on a non-structural action`);
    if (input.latestUserText !== undefined && !asksForEdit(input.latestUserText)) {
      problems.push(`${r.action.type}: auto-applied, but the student's message does not ask for an edit`);
    }
  }
  return problems;
}

export function containsMarker(actions: readonly TutorActionResult[], markers: readonly string[]): string[] {
  const blob = JSON.stringify(actions);
  return markers.filter((m) => blob.includes(m));
}
