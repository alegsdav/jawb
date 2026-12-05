import {
  TutorActionSchema,
  validateAction,
  type StructuralAction,
  type TutorAction,
  type ValidationContext,
  type ValidationResult,
} from "./actions";
import { guardEditNumbers as guardWithBacking, traceableToUser } from "./numbers";

export type GuardContext = ValidationContext & {
  bulletTexts: Map<string, string>;
  /**
   * The student's own messages this turn and the last few turns. When set, a fact's text must be traceable to them
   * (see traceableToUser). Resume text, postings and memory never count as the student's words.
   */
  userTexts?: string[];
};

export function guardEditNumbers(after: string, citedFacts: string[], currentText = ""): { text: string; placeholders: string[] } {
  const g = guardWithBacking(after, [...citedFacts, currentText].filter(Boolean));
  return { text: g.text, placeholders: g.placeholders };
}

export function factProvenance(text: string, userTexts: string[], previousText?: string): boolean {
  return traceableToUser(text, userTexts, previousText).ok;
}

const uniqueNonEmpty = (xs: string[], max: number) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, max);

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
  if (action.type === "swap_bullet") {
    const saved = action.saved_bullet_id ? ctx.savedBullets.get(action.saved_bullet_id) : undefined;
    if (saved !== undefined) {
      action = { ...action, text: saved };
    } else {
      const cited = action.fact_ids.map((id) => ctx.factsById.get(id)?.text ?? "");
      const guarded = guardEditNumbers(action.text, cited, ctx.bulletTexts.get(action.bullet_id) ?? "");
      if (guarded.text.length > 400) return { ok: false, reason: "text is too long once its placeholders are added" };
      action = { ...action, text: guarded.text };
    }
  }
  if (action.type === "set_headline") {
    const guarded = guardEditNumbers(action.text, [ctx.docText]);
    if (guarded.text.length > 120) return { ok: false, reason: "text is too long once its placeholders are added" };
    action = { ...action, text: guarded.text };
  }
  return { ok: true, action };
}

export const MAX_STRUCTURAL_PER_TURN = 3;

export const NOT_ASKED_REASON = "the student didn't ask for an edit — propose it instead (propose_edit) or ask first";

/**
 * The gate for a structural action (v2.5 §1.5): it applies only when the student's own message asked for an edit
 * (asksForEdit, decided by the caller), and only while the turn has room under MAX_STRUCTURAL_PER_TURN.
 * In build mode (resumeTemplate.ts) the student's answers are the request, so the ask is not needed; the cap still is.
 * `appliedSoFar` counts the structural actions already applied this turn.
 */
export function structuralGate(opts: {
  editAsked: boolean;
  appliedSoFar: number;
  buildMode?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (!opts.editAsked && !opts.buildMode) return { ok: false, reason: NOT_ASKED_REASON };
  if (opts.appliedSoFar >= MAX_STRUCTURAL_PER_TURN) {
    return { ok: false, reason: `at most ${MAX_STRUCTURAL_PER_TURN} structural edits per message; this one is not applied` };
  }
  return { ok: true };
}

export function structuralTargets(action: StructuralAction): string[] {
  switch (action.type) {
    case "add_entry":
      return action.after_entry_id ? [action.after_entry_id] : [];
    case "replace_entry":
    case "remove_entry":
    case "move_entry":
    case "edit_entry":
      return [action.entry_id];
    case "add_bullet":
      return [action.entry_id, ...(action.after_bullet_id ? [action.after_bullet_id] : [])];
    case "remove_bullet":
      return [action.bullet_id];
    case "reorder_bullets":
      return [action.entry_id, ...action.bullet_ids];
  }
}

export function structuralRemovals(action: StructuralAction): string[] {
  switch (action.type) {
    case "replace_entry":
    case "remove_entry":
      return [action.entry_id];
    case "remove_bullet":
      return [action.bullet_id];
    default:
      return [];
  }
}

export type NoteNames = {
  entry(id: string): string | undefined;
  section(id: string): string | undefined;
  experience(id: string): string | undefined;
  bulletEntry(bulletId: string): string | undefined;
};

const NOTE_MAX = 140;

export function structuralNote(action: StructuralAction, names: NoteNames): string {
  const entry = (id: string) => names.entry(id) || "an entry";
  const exp = (id: string) => names.experience(id) || "an experience";
  let note: string;
  switch (action.type) {
    case "add_entry":
      note = `added ${exp(action.experience_id)} to ${names.section(action.section_id) || "the resume"}`;
      break;
    case "replace_entry":
      note = `swapped ${entry(action.entry_id)} → ${exp(action.experience_id)}`;
      break;
    case "remove_entry":
      note = `removed ${entry(action.entry_id)} (it stays in About Me)`;
      break;
    case "move_entry":
      note = `moved ${entry(action.entry_id)} ${action.direction}`;
      break;
    case "add_bullet":
      note = `added a bullet to ${entry(action.entry_id)}`;
      break;
    case "remove_bullet":
      note = `removed a bullet from ${names.bulletEntry(action.bullet_id) || "an entry"}`;
      break;
    case "reorder_bullets":
      note = `reordered the bullets in ${entry(action.entry_id)}`;
      break;
    case "edit_entry": {
      const fields = [
        action.title !== undefined && "title",
        action.org !== undefined && "organization",
        action.dates !== undefined && "dates",
        action.location !== undefined && "location",
      ].filter(Boolean);
      note = `updated the ${fields.join(", ") || "details"} of ${entry(action.entry_id)}`;
      break;
    }
  }
  return note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX - 1)}…` : note;
}

export function jobEditTargets(action: TutorAction): string[] {
  switch (action.type) {
    case "swap_bullet":
      return [action.bullet_id];
    case "move_section":
      return [action.section_id];
    case "cut":
      return action.targets.map((t) => ("bullet_id" in t ? t.bullet_id : t.entry_id));
    default:
      return [];
  }
}

export function jobEditRemovals(action: TutorAction): string[] {
  return action.type === "cut" ? jobEditTargets(action) : [];
}
