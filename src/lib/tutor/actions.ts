/**
 * The tutor's actions (spec §4.3): the only things the model can do. Each one is a zod schema. The model
 * calls them as AI SDK tools (ACTION_TOOL_SCHEMAS gives each tool's input schema); the server parses what
 * comes back with TutorActionSchema and then checks it with validateAction before anything reaches the client.
 *
 * Ids are checked against the student's own data: a bullet or entry id must be on the current master, a fact or
 * experience id must belong to this student. Rejected actions are dropped and logged, never shown.
 *
 * The structural actions (v2.5 §2) edit the master's entries and bullets: add, replace, remove and move whole
 * entries; add, remove and reorder bullets; edit an entry's title, org, dates or location. Their ids are master
 * paragraph ids (or the student's experience ids), checked the same way.
 */
import { z } from "zod";
import type { Fact } from "../types";
import type { Experience } from "./types";

const text = (max: number) => z.string().min(1).max(max);
/** Paragraph ids on the master document (8 characters) and other short ids. */
const docId = z.string().min(1).max(64);

const ExperienceKindSchema = z.enum(["work", "project", "leadership", "education", "other"]);

export const SaveFactInput = z.object({
  text: text(300),
  experience_id: z.uuid().optional(),
});

export const UpdateFactInput = z.object({
  fact_id: z.uuid(),
  text: text(300),
});

export const LinkFactInput = z.object({
  fact_id: z.uuid(),
  experience_id: z.uuid(),
});

export const CreateExperienceInput = z.object({
  kind: ExperienceKindSchema,
  title: text(120),
  org: z.string().max(120).optional(),
  dates: z.string().max(60).optional(),
  location: z.string().max(120).optional(),
});

export const SourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fact"), fact_id: z.uuid() }),
  z.object({ kind: z.literal("posting") }),
]);

export type EditSource = z.infer<typeof SourceSchema>;

/**
 * The sources of an edit with repeats removed: one row per fact, and one for the job posting, in their first order.
 * The model can cite the same fact twice; the card shows it once.
 */
export function uniqueSources(sources: readonly EditSource[]): EditSource[] {
  const seen = new Set<string>();
  return sources.filter((s) => {
    const key = s.kind === "fact" ? `fact:${s.fact_id}` : "posting";
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const ProposeEditInput = z.object({
  /** Rewrite this bullet. */
  bullet_id: docId.optional(),
  /** With no bullet_id: a new bullet under this entry. */
  entry_id: docId.optional(),
  before: z.string().max(400).optional(),
  after: text(400),
  why: text(400),
  sources: z.array(SourceSchema),
});

export const ShowExamplesInput = z.object({
  topic: text(120),
  bullets: z.array(text(400)).min(2).max(4),
  for_bullet_id: docId.optional(),
  for_entry_id: docId.optional(),
});

export const AskQuestionInput = z.object({
  question: text(400),
  /** Quick-reply suggestions the student can send as their reply. */
  chips: z.array(text(60)).max(4).optional(),
});

export const SetGoalInput = z.object({
  goals: z.array(text(200)).max(10),
});

// ---------- structural edits (v2.5 §2) ----------

/** Add an entry (experience `experience_id`, which must be the student's) to a master section, after an entry or first. */
export const AddEntryInput = z.object({
  section_id: docId,
  experience_id: z.uuid(),
  after_entry_id: docId.optional(),
});

/** Put the student's experience `experience_id` in the place of a master entry. */
export const ReplaceEntryInput = z.object({
  entry_id: docId,
  experience_id: z.uuid(),
});

export const RemoveEntryInput = z.object({
  entry_id: docId,
});

export const MoveEntryInput = z.object({
  entry_id: docId,
  direction: z.enum(["up", "down"]),
});

/** A new bullet at the end of an entry, or right after `after_bullet_id` (which must be one of that entry's bullets). */
export const AddBulletInput = z.object({
  entry_id: docId,
  text: text(400),
  after_bullet_id: docId.optional(),
});

export const RemoveBulletInput = z.object({
  bullet_id: docId,
});

/** The entry's bullets in a new order: exactly its current bullet ids, each once. */
export const ReorderBulletsInput = z.object({
  entry_id: docId,
  bullet_ids: z.array(docId).min(1).max(30),
});

/** Changes some of an entry's title, org, dates or location (at least one must be given; checked in validateAction). */
export const EditEntryInput = z.object({
  entry_id: docId,
  title: text(120).optional(),
  org: z.string().max(120).optional(),
  dates: z.string().max(60).optional(),
  location: z.string().max(120).optional(),
});

/** The input schema of each action, without the `type` field. Used as the AI SDK tool input schemas. */
export const ACTION_TOOL_SCHEMAS = {
  save_fact: SaveFactInput,
  update_fact: UpdateFactInput,
  link_fact: LinkFactInput,
  create_experience: CreateExperienceInput,
  propose_edit: ProposeEditInput,
  show_examples: ShowExamplesInput,
  ask_question: AskQuestionInput,
  set_goal: SetGoalInput,
  add_entry: AddEntryInput,
  replace_entry: ReplaceEntryInput,
  remove_entry: RemoveEntryInput,
  move_entry: MoveEntryInput,
  add_bullet: AddBulletInput,
  remove_bullet: RemoveBulletInput,
  reorder_bullets: ReorderBulletsInput,
  edit_entry: EditEntryInput,
} as const;

/** The names of the actions the model is offered (the chat tools), structural ones included (v2.5 §1). */
export type ActionName = keyof typeof ACTION_TOOL_SCHEMAS;

/** The structural actions, discriminated on `type`: the ones the document applies (DocBridge.applyStructural). */
export const StructuralActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add_entry"), ...AddEntryInput.shape }),
  z.object({ type: z.literal("replace_entry"), ...ReplaceEntryInput.shape }),
  z.object({ type: z.literal("remove_entry"), ...RemoveEntryInput.shape }),
  z.object({ type: z.literal("move_entry"), ...MoveEntryInput.shape }),
  z.object({ type: z.literal("add_bullet"), ...AddBulletInput.shape }),
  z.object({ type: z.literal("remove_bullet"), ...RemoveBulletInput.shape }),
  z.object({ type: z.literal("reorder_bullets"), ...ReorderBulletsInput.shape }),
  z.object({ type: z.literal("edit_entry"), ...EditEntryInput.shape }),
]);

export type StructuralAction = z.infer<typeof StructuralActionSchema>;
export type StructuralActionType = StructuralAction["type"];

/** The structural action types, as a set (client-safe: this file imports only zod and types). */
export const STRUCTURAL_TYPES: ReadonlySet<string> = new Set<StructuralActionType>([
  "add_entry", "replace_entry", "remove_entry", "move_entry", "add_bullet", "remove_bullet", "reorder_bullets", "edit_entry",
]);

/** True for the structural actions (the ones the document applies). */
export function isStructuralAction(action: { type: string }): action is StructuralAction {
  return STRUCTURAL_TYPES.has(action.type);
}

/** Every action, discriminated on `type`. Parse the model's output with this before using it. */
export const TutorActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("save_fact"), ...SaveFactInput.shape }),
  z.object({ type: z.literal("update_fact"), ...UpdateFactInput.shape }),
  z.object({ type: z.literal("link_fact"), ...LinkFactInput.shape }),
  z.object({ type: z.literal("create_experience"), ...CreateExperienceInput.shape }),
  z.object({ type: z.literal("propose_edit"), ...ProposeEditInput.shape }),
  z.object({ type: z.literal("show_examples"), ...ShowExamplesInput.shape }),
  z.object({ type: z.literal("ask_question"), ...AskQuestionInput.shape }),
  z.object({ type: z.literal("set_goal"), ...SetGoalInput.shape }),
  z.object({ type: z.literal("add_entry"), ...AddEntryInput.shape }),
  z.object({ type: z.literal("replace_entry"), ...ReplaceEntryInput.shape }),
  z.object({ type: z.literal("remove_entry"), ...RemoveEntryInput.shape }),
  z.object({ type: z.literal("move_entry"), ...MoveEntryInput.shape }),
  z.object({ type: z.literal("add_bullet"), ...AddBulletInput.shape }),
  z.object({ type: z.literal("remove_bullet"), ...RemoveBulletInput.shape }),
  z.object({ type: z.literal("reorder_bullets"), ...ReorderBulletsInput.shape }),
  z.object({ type: z.literal("edit_entry"), ...EditEntryInput.shape }),
]);

export type TutorAction = z.infer<typeof TutorActionSchema>;
export type SaveFact = z.infer<typeof SaveFactInput>;
export type UpdateFact = z.infer<typeof UpdateFactInput>;
export type LinkFact = z.infer<typeof LinkFactInput>;
export type CreateExperience = z.infer<typeof CreateExperienceInput>;
export type ProposeEdit = z.infer<typeof ProposeEditInput>;
export type ProposeEditSource = z.infer<typeof SourceSchema>;
export type ShowExamples = z.infer<typeof ShowExamplesInput>;
export type AskQuestion = z.infer<typeof AskQuestionInput>;
export type SetGoal = z.infer<typeof SetGoalInput>;

/** One validated action as sent to the client. `id` is stable per action (the same action keeps its id on replay). */
export type TutorActionResult = {
  id: string;
  action: TutorAction;
  applied?: {
    fact?: Fact;
    previous_text?: string;
    experience?: Experience;
    /** save_fact matched a fact the student already had: nothing was written, so there is nothing to undo. */
    duplicate?: true;
    /** propose_edit: the facts it cites, with the text and date the edit card shows ("From what you said · Nov 12"). */
    sources?: { fact_id: string; text: string; created_at: string }[];
    /**
     * The ask_question that follows an auto-link "ask": the experiences the fact may belong to. Stored with the reply,
     * so the next turn can see the open question (autolink.ts pendingLinkFrom) and link_fact the student's answer.
     */
    link_candidates?: { experience_id: string; title: string }[];
    /** A structural action the client applied on arrival, without a card (v2.5 §1.1). */
    auto?: true;
    /** The line the chat shows for an applied structural action, e.g. "Edited your resume: swapped CardSniffer → Parking App". */
    note?: string;
  };
};

/**
 * What the server knows about the student and the current master, for validateAction. The master parts come from
 * masterIdsOf (./masterIds.ts), which builds them from the master document.
 */
export type ValidationContext = {
  /** Ids of the student's own facts. */
  ownedFactIds: Set<string>;
  /** Ids of the student's own experiences. */
  ownedExperienceIds: Set<string>;
  /** Paragraph ids of the bullets on the current master (outlineFromDoc). */
  masterBulletIds: Set<string>;
  /** Paragraph ids of the entries on the current master (outlineFromDoc). */
  masterEntryIds: Set<string>;
  /** Paragraph ids of the sections on the current master (outlineFromDoc). */
  masterSectionIds: Set<string>;
  /** For each entry on the current master, its bullets' paragraph ids in document order. */
  masterBulletsByEntry: Map<string, string[]>;
  factsById: Map<string, Fact>;
};

export type ValidationResult = { ok: true; action: TutorAction } | { ok: false; reason: string };

/**
 * Checks that every id an action names belongs to the student or to the current master, and that every cited
 * fact exists. Schema parsing is the caller's job (TutorActionSchema). The number guard for propose_edit is not
 * here: workstream B adds it in guard.ts.
 *
 * Structural rules: reorder_bullets must name exactly the entry's current bullets, each once, in a different order;
 * edit_entry must change at least one field.
 */
export function validateAction(action: TutorAction, ctx: ValidationContext): ValidationResult {
  const bad = (reason: string): ValidationResult => ({ ok: false, reason });
  const ownsExperience = (id: string) => ctx.ownedExperienceIds.has(id);
  const onMasterEntry = (id: string) => ctx.masterEntryIds.has(id);
  switch (action.type) {
    case "save_fact":
      if (action.experience_id && !ctx.ownedExperienceIds.has(action.experience_id)) return bad("experience_id is not the student's");
      return { ok: true, action };
    case "update_fact":
      if (!ctx.ownedFactIds.has(action.fact_id)) return bad("fact_id is not the student's");
      return { ok: true, action };
    case "link_fact":
      if (!ctx.ownedFactIds.has(action.fact_id)) return bad("fact_id is not the student's");
      if (!ctx.ownedExperienceIds.has(action.experience_id)) return bad("experience_id is not the student's");
      return { ok: true, action };
    case "create_experience":
      return { ok: true, action };
    case "propose_edit":
      if (action.bullet_id && !ctx.masterBulletIds.has(action.bullet_id)) return bad("bullet_id is not on the master");
      if (action.entry_id && !ctx.masterEntryIds.has(action.entry_id)) return bad("entry_id is not on the master");
      for (const s of action.sources) {
        if (s.kind !== "fact") continue;
        if (!ctx.ownedFactIds.has(s.fact_id) || !ctx.factsById.has(s.fact_id)) return bad("a cited fact does not exist");
      }
      return { ok: true, action };
    case "show_examples":
      if (action.for_bullet_id && !ctx.masterBulletIds.has(action.for_bullet_id)) return bad("for_bullet_id is not on the master");
      if (action.for_entry_id && !ctx.masterEntryIds.has(action.for_entry_id)) return bad("for_entry_id is not on the master");
      return { ok: true, action };
    case "ask_question":
    case "set_goal":
      return { ok: true, action };
    case "add_entry":
      if (!ownsExperience(action.experience_id)) return bad("experience_id is not the student's");
      if (!ctx.masterSectionIds.has(action.section_id)) return bad("section_id is not on the master");
      if (action.after_entry_id && !onMasterEntry(action.after_entry_id)) return bad("after_entry_id is not on the master");
      return { ok: true, action };
    case "replace_entry":
      if (!ownsExperience(action.experience_id)) return bad("experience_id is not the student's");
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the master");
      return { ok: true, action };
    case "remove_entry":
    case "move_entry":
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the master");
      return { ok: true, action };
    case "add_bullet": {
      const bullets = ctx.masterBulletsByEntry.get(action.entry_id);
      if (!bullets) return bad("entry_id is not on the master");
      if (action.after_bullet_id && !bullets.includes(action.after_bullet_id)) return bad("after_bullet_id is not a bullet of that entry");
      return { ok: true, action };
    }
    case "remove_bullet":
      if (!ctx.masterBulletIds.has(action.bullet_id)) return bad("bullet_id is not on the master");
      return { ok: true, action };
    case "reorder_bullets": {
      const current = ctx.masterBulletsByEntry.get(action.entry_id);
      if (!current) return bad("entry_id is not on the master");
      const asked = action.bullet_ids;
      if (new Set(asked).size !== asked.length) return bad("bullet_ids repeats a bullet");
      if (asked.length !== current.length || asked.some((id) => !current.includes(id))) {
        return bad("bullet_ids must be exactly the entry's bullets");
      }
      if (asked.every((id, i) => id === current[i])) return bad("bullet_ids is the entry's current order");
      return { ok: true, action };
    }
    case "edit_entry":
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the master");
      if ([action.title, action.org, action.dates, action.location].every((v) => v === undefined)) {
        return bad("edit_entry changes no field");
      }
      return { ok: true, action };
  }
}
