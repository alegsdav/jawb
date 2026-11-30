/**
 * The server-side checks on what the model asks for (spec §4.3, §9). `fullValidate` is the one entry point: it parses
 * the tool call with TutorActionSchema, runs validateAction, checks that a fact's text comes from the student's own
 * messages, and for propose_edit runs the number guard, so a number that nothing backs becomes a labelled placeholder
 * before it can reach the document. The number and provenance rules themselves live in ./numbers.ts.
 */
import {
  TutorActionSchema,
  validateAction,
  type TutorAction,
  type ValidationContext,
  type ValidationResult,
} from "./actions";
import { guardEditNumbers as guardWithBacking, traceableToUser } from "./numbers";

export type GuardContext = ValidationContext & {
  /** The current text of each bullet on the master, by paragraph id (for `before`). */
  bulletTexts: Map<string, string>;
  /**
   * The student's own messages this turn and the last few turns. When set, a fact's text must be traceable to them
   * (see traceableToUser). Resume text, postings and memory never count as the student's words.
   */
  userTexts?: string[];
};

/**
 * Replaces each number in `after` that nothing backs with a placeholder. The backing is the cited facts' texts and the
 * target bullet's current text. See ./numbers.ts for the rule; this is its entry point for a propose_edit.
 */
export function guardEditNumbers(after: string, citedFacts: string[], currentText = ""): { text: string; placeholders: string[] } {
  const g = guardWithBacking(after, [...citedFacts, currentText].filter(Boolean));
  return { text: g.text, placeholders: g.placeholders };
}

/** Whether a fact's text comes from the student's own words (see traceableToUser). */
export function factProvenance(text: string, userTexts: string[], previousText?: string): boolean {
  return traceableToUser(text, userTexts, previousText).ok;
}

const uniqueNonEmpty = (xs: string[], max: number) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, max);

/**
 * Trims, drops blanks and duplicates, and caps the list fields (chips, goals) before the schema sees them, so one blank
 * suggestion doesn't cost the whole action. Other fields are left for the schema to judge.
 */
function tidyLists(toolName: string, input: Record<string, unknown>): Record<string, unknown> {
  if (toolName === "ask_question" && Array.isArray(input.chips)) {
    const chips = uniqueNonEmpty(input.chips.filter((c): c is string => typeof c === "string"), 4);
    return { ...input, chips: chips.length ? chips : undefined };
  }
  if (toolName === "set_goal" && Array.isArray(input.goals)) {
    return { ...input, goals: uniqueNonEmpty(input.goals.filter((g): g is string => typeof g === "string"), 10) };
  }
  return input;
}

/**
 * Parses one tool call from the model and checks it. The model's extra fields are dropped by the schema (so a
 * model-supplied message_id is ignored). Returns the action as it may be shown and saved, or the reason it was dropped.
 */
export function fullValidate(raw: { toolName: string; input: unknown }, ctx: GuardContext): ValidationResult {
  const fields = raw.input && typeof raw.input === "object" && !Array.isArray(raw.input) ? raw.input : {};
  const parsed = TutorActionSchema.safeParse({ ...tidyLists(raw.toolName, fields as Record<string, unknown>), type: raw.toolName });
  if (!parsed.success) return { ok: false, reason: `schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  const checked = validateAction(parsed.data, ctx);
  if (!checked.ok) return checked;

  let action: TutorAction = parsed.data;
  if ((action.type === "save_fact" || action.type === "update_fact") && ctx.userTexts) {
    // A correction may keep the wording of the fact it replaces, which the student already accepted.
    const previous = action.type === "update_fact" ? ctx.factsById.get(action.fact_id)?.text : undefined;
    const t = traceableToUser(action.text, ctx.userTexts, previous);
    if (!t.ok) return { ok: false, reason: `not from the student's words: ${t.reason}` };
  }
  if (action.type === "propose_edit") {
    const cited = action.sources.flatMap((s) => (s.kind === "fact" ? [ctx.factsById.get(s.fact_id)?.text ?? ""] : []));
    // The bullet's own current text backs its numbers too; `before` is the master's text, never the model's.
    const current = action.bullet_id ? ctx.bulletTexts.get(action.bullet_id) ?? "" : "";
    const guarded = guardEditNumbers(action.after, cited, current);
    if (guarded.text.length > 400) return { ok: false, reason: "after is too long once its placeholders are added" };
    const before = action.bullet_id ? ctx.bulletTexts.get(action.bullet_id) ?? action.before : action.before;
    action = { ...action, after: guarded.text, before };
  }
  return { ok: true, action };
}
