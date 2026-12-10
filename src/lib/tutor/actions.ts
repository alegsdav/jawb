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
import { keywordInText } from "../keywords";
import { dateEndKey, isNewestFirst } from "./chronology";
import type { Experience, TutorScope } from "./types";

const text = (max: number) => z.string().min(1).max(max);
const docId = z.string().min(1).max(64);
const requirementIds = z.array(z.string().min(1).max(16)).max(8).optional();
const factIds = z.array(z.uuid()).max(4).default([]);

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
  bullet_id: docId.optional(),
  entry_id: docId.optional(),
  before: z.string().max(400).optional(),
  after: text(400),
  why: text(400),
  sources: z.array(SourceSchema),
  requirement_ids: requirementIds,
});

export const ShowExamplesInput = z.object({
  topic: text(120),
  bullets: z.array(text(400)).min(2).max(4),
  for_bullet_id: docId.optional(),
  for_entry_id: docId.optional(),
});

export const SwapBulletInput = z.object({
  bullet_id: docId,
  text: text(400),
  saved_bullet_id: z.uuid().optional(),
  fact_ids: factIds,
  why: text(400),
  requirement_ids: requirementIds,
});

export const MoveSectionInput = z.object({
  section_id: docId,
  direction: z.enum(["up", "down"]),
  requirement_ids: requirementIds,
});

export const AddSkillInput = z.object({
  text: text(60),
  fact_ids: factIds,
  requirement_ids: requirementIds,
});

export const CutInput = z.object({
  targets: z
    .array(z.union([z.strictObject({ bullet_id: docId }), z.strictObject({ entry_id: docId })]))
    .min(1)
    .max(6),
  why: text(400),
  requirement_ids: requirementIds,
});

export const AskQuestionInput = z.object({
  question: text(400),
  chips: z.array(text(60)).max(4).optional(),
});

export const SetGoalInput = z.object({
  goals: z.array(text(200)).max(10),
});

export const SaveSkillInput = z.object({ text: text(120) });

export const AddEntryInput = z.object({
  section_id: docId,
  experience_id: z.uuid(),
  after_entry_id: docId.optional(),
});

export const ReplaceEntryInput = z.object({
  entry_id: docId,
  experience_id: z.uuid(),
  requirement_ids: requirementIds,
});

export const RemoveEntryInput = z.object({
  entry_id: docId,
});

export const MoveEntryInput = z.object({
  entry_id: docId,
  direction: z.enum(["up", "down"]),
  break_order: z
    .boolean()
    .optional()
    .describe("Job copy only: true lets this move put an older entry above a newer one. Set it only after the student agreed."),
  requirement_ids: requirementIds,
});

export const AddBulletInput = z.object({
  entry_id: docId,
  text: text(400),
  after_bullet_id: docId.optional(),
  requirement_ids: requirementIds,
});

export const RemoveBulletInput = z.object({
  bullet_id: docId,
  requirement_ids: requirementIds,
});

export const ReorderBulletsInput = z.object({
  entry_id: docId,
  bullet_ids: z.array(docId).min(1).max(30),
  requirement_ids: requirementIds,
});

export const EditEntryInput = z.object({
  entry_id: docId,
  title: text(120).optional(),
  org: z.string().max(120).optional(),
  dates: z.string().max(60).optional(),
  location: z.string().max(120).optional(),
});

export const ACTION_TOOL_SCHEMAS = {
  save_fact: SaveFactInput,
  update_fact: UpdateFactInput,
  link_fact: LinkFactInput,
  create_experience: CreateExperienceInput,
  propose_edit: ProposeEditInput,
  show_examples: ShowExamplesInput,
  ask_question: AskQuestionInput,
  set_goal: SetGoalInput,
  save_skill: SaveSkillInput,
  add_entry: AddEntryInput,
  replace_entry: ReplaceEntryInput,
  remove_entry: RemoveEntryInput,
  move_entry: MoveEntryInput,
  add_bullet: AddBulletInput,
  remove_bullet: RemoveBulletInput,
  reorder_bullets: ReorderBulletsInput,
  edit_entry: EditEntryInput,
  swap_bullet: SwapBulletInput,
  move_section: MoveSectionInput,
  add_skill: AddSkillInput,
  cut: CutInput,
} as const;

export type ActionName = keyof typeof ACTION_TOOL_SCHEMAS;

export const JOB_ONLY_ACTIONS = ["swap_bullet", "move_section", "add_skill", "cut"] as const;
export type JobOnlyAction = (typeof JOB_ONLY_ACTIONS)[number];

const JOB_ONLY_SET: ReadonlySet<string> = new Set<string>(JOB_ONLY_ACTIONS);

export function isJobOnlyAction(name: string): name is JobOnlyAction {
  return JOB_ONLY_SET.has(name);
}

export function toolSchemaFor(name: ActionName, scope: TutorScope): z.ZodObject {
  const schema: z.ZodObject = ACTION_TOOL_SCHEMAS[name];
  const jobOnlyKeys = ["requirement_ids", "break_order"];
  if (scope.kind === "job" || !jobOnlyKeys.some((key) => key in schema.shape)) return schema;
  return z.object(Object.fromEntries(Object.entries(schema.shape).filter(([key]) => !jobOnlyKeys.includes(key))));
}

export function toolNamesFor(scope: TutorScope): ActionName[] {
  const names = Object.keys(ACTION_TOOL_SCHEMAS) as ActionName[];
  return scope.kind === "master" ? names.filter((name) => !JOB_ONLY_SET.has(name)) : names;
}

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

export function isStructuralAction(action: { type: string }): action is StructuralAction {
  return STRUCTURAL_TYPES.has(action.type);
}

export const TutorActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("save_fact"), ...SaveFactInput.shape }),
  z.object({ type: z.literal("update_fact"), ...UpdateFactInput.shape }),
  z.object({ type: z.literal("link_fact"), ...LinkFactInput.shape }),
  z.object({ type: z.literal("create_experience"), ...CreateExperienceInput.shape }),
  z.object({ type: z.literal("propose_edit"), ...ProposeEditInput.shape }),
  z.object({ type: z.literal("show_examples"), ...ShowExamplesInput.shape }),
  z.object({ type: z.literal("ask_question"), ...AskQuestionInput.shape }),
  z.object({ type: z.literal("set_goal"), ...SetGoalInput.shape }),
  z.object({ type: z.literal("save_skill"), ...SaveSkillInput.shape }),
  z.object({ type: z.literal("add_entry"), ...AddEntryInput.shape }),
  z.object({ type: z.literal("replace_entry"), ...ReplaceEntryInput.shape }),
  z.object({ type: z.literal("remove_entry"), ...RemoveEntryInput.shape }),
  z.object({ type: z.literal("move_entry"), ...MoveEntryInput.shape }),
  z.object({ type: z.literal("add_bullet"), ...AddBulletInput.shape }),
  z.object({ type: z.literal("remove_bullet"), ...RemoveBulletInput.shape }),
  z.object({ type: z.literal("reorder_bullets"), ...ReorderBulletsInput.shape }),
  z.object({ type: z.literal("edit_entry"), ...EditEntryInput.shape }),
  z.object({ type: z.literal("swap_bullet"), ...SwapBulletInput.shape }),
  z.object({ type: z.literal("move_section"), ...MoveSectionInput.shape }),
  z.object({ type: z.literal("add_skill"), ...AddSkillInput.shape }),
  z.object({ type: z.literal("cut"), ...CutInput.shape }),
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
export type SwapBullet = z.infer<typeof SwapBulletInput>;
export type MoveSection = z.infer<typeof MoveSectionInput>;
export type AddSkill = z.infer<typeof AddSkillInput>;
export type Cut = z.infer<typeof CutInput>;

/** One validated action as sent to the client. `id` is stable per action (the same action keeps its id on replay). */
export type TutorActionResult = {
  id: string;
  action: TutorAction;
  applied?: {
    fact?: Fact;
    previous_text?: string;
    experience?: Experience;
    duplicate?: true;
    sources?: { fact_id: string; text: string; created_at: string; source?: string; source_label?: string | null }[];
    /**
     * The ask_question that follows an auto-link "ask": the experiences the fact may belong to. Stored with the reply,
     * so the next turn can see the open question (autolink.ts pendingLinkFrom) and link_fact the student's answer.
     */
    link_candidates?: { experience_id: string; title: string }[];
    auto?: true;
    note?: string;
  };
};

export type JobOnlyTutorAction = Extract<TutorAction, { type: JobOnlyAction }>;

const endSentence = (text: string): string => {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

const countOf = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function cutSummary(targets: z.infer<typeof CutInput>["targets"]): string {
  const entries = targets.filter((t) => "entry_id" in t).length;
  const bullets = targets.length - entries;
  const parts = [
    ...(entries ? [countOf(entries, "entry", "entries")] : []),
    ...(bullets ? [countOf(bullets, "bullet", "bullets")] : []),
  ];
  return `Cut ${parts.join(" and ")}`;
}

export function jobActionLine(action: JobOnlyTutorAction): string {
  const why = "why" in action && action.why ? ` ${endSentence(action.why)}` : "";
  switch (action.type) {
    case "swap_bullet":
      return `Swap a bullet.${why}`;
    case "move_section":
      return `Move a section ${action.direction}.`;
    case "add_skill":
      return `Add skill: ${action.text.trim()}`;
    case "cut":
      return `${cutSummary(action.targets)}.${why}`;
  }
}

export type ValidationContext = {
  scope: "master" | "job";
  ownedFactIds: Set<string>;
  ownedExperienceIds: Set<string>;
  masterBulletIds: Set<string>;
  masterEntryIds: Set<string>;
  masterSectionIds: Set<string>;
  masterBulletsByEntry: Map<string, string[]>;
  entriesBySection: Map<string, { id: string; dates: string }[]>;
  factsById: Map<string, Fact>;
  requirementIds: Set<string>;
  savedBullets: Map<string, string>;
  docText: string;
  userTexts?: string[];
  editAsked?: boolean;
};

export type ValidationResult = { ok: true; action: TutorAction } | { ok: false; reason: string };

export const NEWEST_FIRST_BROKEN =
  "move_entry would put an older entry above a newer one. Keep entries newest first: ask the student, and set break_order only after they agree in a later message";

type DatedEntry = { id: string; dates: string };

function sectionMove(sections: Map<string, DatedEntry[]>, entryId: string, direction: "up" | "down") {
  for (const [sectionId, items] of sections) {
    const at = items.findIndex((item) => item.id === entryId);
    if (at < 0) continue;
    const to = direction === "up" ? at - 1 : at + 1;
    if (to < 0 || to >= items.length) return null;
    const moved = [...items];
    [moved[at], moved[to]] = [moved[to], moved[at]];
    return { sectionId, before: items, after: moved };
  }
  return null;
}

export function recordEntryMove(sections: Map<string, DatedEntry[]>, entryId: string, direction: "up" | "down"): void {
  const move = sectionMove(sections, entryId, direction);
  if (move) sections.set(move.sectionId, move.after);
}

export function recordEntryRemoval(sections: Map<string, DatedEntry[]>, entryId: string): void {
  for (const [sectionId, items] of sections) {
    if (items.some((item) => item.id === entryId)) sections.set(sectionId, items.filter((item) => item.id !== entryId));
  }
}

function movesOutOfNewestFirst(entryId: string, direction: "up" | "down", ctx: ValidationContext): boolean {
  const move = sectionMove(ctx.entriesBySection, entryId, direction);
  if (!move) return false;
  const keysOf = (items: DatedEntry[]) => items.map((item) => dateEndKey(item.dates));
  return isNewestFirst(keysOf(move.before)) && !isNewestFirst(keysOf(move.after));
}

export function bareSkill(text: string): string {
  return text.trim().replace(/^\s*(?:missing from your resume|on your resume)\s*:\s*/i, "").trim();
}

export function namesSkill(skill: string, text: string): boolean {
  return skill.length > 0 && text.split(/\r?\n/).some((l) => keywordInText(skill, l, { plurals: false }));
}

export function validateAction(action: TutorAction, ctx: ValidationContext): ValidationResult {
  if (ctx.scope === "master" && "requirement_ids" in action && action.requirement_ids !== undefined) {
    return checkAction({ ...action, requirement_ids: undefined }, ctx);
  }
  return checkAction(action, ctx);
}

function checkAction(action: TutorAction, ctx: ValidationContext): ValidationResult {
  const bad = (reason: string): ValidationResult => ({ ok: false, reason });
  const ownsExperience = (id: string) => ctx.ownedExperienceIds.has(id);
  const onMasterEntry = (id: string) => ctx.masterEntryIds.has(id);
  const citesOwnFacts = (ids: string[]) => ids.every((id) => ctx.ownedFactIds.has(id) && ctx.factsById.has(id));
  if (ctx.scope === "master" && JOB_ONLY_SET.has(action.type)) return bad("only a job's tutor can do that");
  const requirementIds = "requirement_ids" in action ? action.requirement_ids ?? [] : [];
  if (requirementIds.some((id) => !ctx.requirementIds.has(id))) return bad("a requirement id is not in this posting");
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
      if (action.bullet_id && !ctx.masterBulletIds.has(action.bullet_id)) return bad("bullet_id is not on the resume");
      if (action.entry_id && !ctx.masterEntryIds.has(action.entry_id)) return bad("entry_id is not on the resume");
      for (const s of action.sources) {
        if (s.kind !== "fact") continue;
        if (!ctx.ownedFactIds.has(s.fact_id) || !ctx.factsById.has(s.fact_id)) return bad("a cited fact does not exist");
      }
      return { ok: true, action };
    case "show_examples":
      if (action.for_bullet_id && !ctx.masterBulletIds.has(action.for_bullet_id)) return bad("for_bullet_id is not on the resume");
      if (action.for_entry_id && !ctx.masterEntryIds.has(action.for_entry_id)) return bad("for_entry_id is not on the resume");
      return { ok: true, action };
    case "ask_question":
    case "set_goal":
      return { ok: true, action };
    case "add_entry":
      if (!ownsExperience(action.experience_id)) return bad("experience_id is not the student's");
      if (!ctx.masterSectionIds.has(action.section_id)) return bad("section_id is not on the resume");
      if (action.after_entry_id && !onMasterEntry(action.after_entry_id)) return bad("after_entry_id is not on the resume");
      return { ok: true, action };
    case "replace_entry":
      if (!ownsExperience(action.experience_id)) return bad("experience_id is not the student's");
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the resume");
      return { ok: true, action };
    case "remove_entry":
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the resume");
      return { ok: true, action };
    case "move_entry":
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the resume");
      if (ctx.scope === "job" && action.break_order !== true && movesOutOfNewestFirst(action.entry_id, action.direction, ctx)) {
        return bad(NEWEST_FIRST_BROKEN);
      }
      return { ok: true, action };
    case "add_bullet": {
      const bullets = ctx.masterBulletsByEntry.get(action.entry_id);
      if (!bullets) return bad("entry_id is not on the resume");
      if (action.after_bullet_id && !bullets.includes(action.after_bullet_id)) return bad("after_bullet_id is not a bullet of that entry");
      return { ok: true, action };
    }
    case "remove_bullet":
      if (!ctx.masterBulletIds.has(action.bullet_id)) return bad("bullet_id is not on the resume");
      return { ok: true, action };
    case "reorder_bullets": {
      const current = ctx.masterBulletsByEntry.get(action.entry_id);
      if (!current) return bad("entry_id is not on the resume");
      const asked = action.bullet_ids;
      if (new Set(asked).size !== asked.length) return bad("bullet_ids repeats a bullet");
      if (asked.length !== current.length || asked.some((id) => !current.includes(id))) {
        return bad("bullet_ids must be exactly the entry's bullets");
      }
      if (asked.every((id, i) => id === current[i])) return bad("bullet_ids is the entry's current order");
      return { ok: true, action };
    }
    case "edit_entry":
      if (!onMasterEntry(action.entry_id)) return bad("entry_id is not on the resume");
      if ([action.title, action.org, action.dates, action.location].every((v) => v === undefined)) {
        return bad("edit_entry changes no field");
      }
      return { ok: true, action };
    case "swap_bullet":
      if (!ctx.masterBulletIds.has(action.bullet_id)) return bad("bullet_id is not on the resume");
      if (action.saved_bullet_id && !ctx.savedBullets.has(action.saved_bullet_id)) return bad("saved_bullet_id is not the student's");
      if (!action.saved_bullet_id && action.fact_ids.length === 0) return bad("swap_bullet needs a saved bullet or a fact");
      if (!citesOwnFacts(action.fact_ids)) return bad("a cited fact does not exist");
      return { ok: true, action };
    case "move_section":
      if (!ctx.masterSectionIds.has(action.section_id)) return bad("section_id is not on the resume");
      return { ok: true, action };
    case "save_skill": {
      const skill = bareSkill(action.text);
      if (!skill) return bad("a skill needs a name");
      if (skill.length > 60) return bad("a skill name is at most 60 characters");
      if (/[,;]/.test(skill)) return bad("save_skill takes one bare skill name per call");
      const [current = "", ...earlier] = ctx.userTexts ?? [];
      const named = namesSkill(skill, current) || (ctx.editAsked === true && earlier.some((t) => namesSkill(skill, t)));
      if (!named) return bad("a skill is saved only when the student's own message names it");
      return { ok: true, action: { ...action, text: skill } };
    }
    case "add_skill": {
      if (!citesOwnFacts(action.fact_ids)) return bad("a cited fact does not exist");
      const skill = bareSkill(action.text);
      const names = (t: string) => namesSkill(skill, t);
      if (action.fact_ids.some((id) => names(ctx.factsById.get(id)?.text ?? "")) || names(ctx.docText)) {
        return { ok: true, action: { ...action, text: skill } };
      }
      if (/[,;]/.test(skill)) return bad("add_skill takes one bare skill name per call");
      const backed = (ctx.userTexts ?? []).some(names);
      if (!backed) return bad("a skill needs a cited fact, a resume line or the student's own message that names it");
      return { ok: true, action: { ...action, text: skill } };
    }
    case "cut": {
      const cutEntries = action.targets.flatMap((t) => ("entry_id" in t ? [t.entry_id] : []));
      const seen = new Set<string>();
      for (const target of action.targets) {
        const key = "bullet_id" in target ? `bullet:${target.bullet_id}` : `entry:${target.entry_id}`;
        if ("bullet_id" in target && !ctx.masterBulletIds.has(target.bullet_id)) return bad("bullet_id is not on the resume");
        if ("entry_id" in target && !ctx.masterEntryIds.has(target.entry_id)) return bad("entry_id is not on the resume");
        if ("bullet_id" in target && cutEntries.some((e) => ctx.masterBulletsByEntry.get(e)?.includes(target.bullet_id))) {
          return bad("cut names a bullet of an entry it also cuts");
        }
        if (seen.has(key)) return bad("cut repeats a target");
        seen.add(key);
      }
      return { ok: true, action };
    }
  }
}
