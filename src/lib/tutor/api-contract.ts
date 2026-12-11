import type { UIMessage } from "ai";
import { z } from "zod";
import type { TutorActionResult } from "./actions";
import { PRIORITY_MAX_CHARS, PRIORITY_MAX_ITEMS, trimPriorityList } from "./priorities";
import type { Experience, ExperienceKind, Memory, RejectedSave, TutorMessage, TutorSettings } from "./types";

export const CHIP_IDS = [
  "forgotten",
  "thin",
  "new_entry",
  "numbers",
  "no_metrics",
  "hit_harder",
  "deeper",
  "keep",
  "top3",
  "cut",
  "ai_sounding",
  "brutal",
  "fix_red",
  "cover_must",
  "fit_page",
] as const;

export type ChipId = (typeof CHIP_IDS)[number];

export const ChipIdSchema = z.enum(CHIP_IDS);

/**
 * The UI message the tutor streams: text parts are the reply; each `data-action` part is one validated action
 * (TutorActionResult), keyed by the action's id so the client can update it in place. A `data-rejected` part is a memory
 * write the server refused ("Couldn't save: ..."), so the student sees that nothing was saved.
 */
export type TutorUIMessage = UIMessage<unknown, { action: TutorActionResult; rejected: RejectedSave }>;

export const PAGE_COUNT_MAX = 20;

export const MessageRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  chip: ChipIdSchema.optional(),
  focus: z
    .object({
      bullet_id: z.string().min(1).max(64).optional(),
      entry_id: z.string().min(1).max(64).optional(),
    })
    .optional(),
  pages: z.number().int().min(1).max(PAGE_COUNT_MAX).optional(),
});

export type MessageRequest = z.infer<typeof MessageRequestSchema>;

export const JobOpenerRequestSchema = z.object({ pages: MessageRequestSchema.shape.pages });

export function messageRequestError(body: unknown): string {
  const text = body && typeof body === "object" ? (body as { text?: unknown }).text : undefined;
  if (text === undefined || (typeof text === "string" && text.trim() === "")) return "Write a message first.";
  if (typeof text === "string" && text.length > 2000) return "That message is too long (2,000 characters max).";
  return "That request isn't valid.";
}

export const ThreadQuerySchema = z.object({
  // Stored timestamps carry a numeric offset ("+00:00"). A raw "+" in a query string decodes to a space, so a space
  // before the offset is read back as "+" (the client encodes it, so this is only a safety net).
  before: z.preprocess(
    (v) => (typeof v === "string" ? v.replace(/ (\d{2}:\d{2})$/, "+$1") : v),
    z.iso.datetime({ offset: true }).optional(),
  ),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export type ThreadQuery = z.infer<typeof ThreadQuerySchema>;

export type ThreadResponse = { messages: TutorMessage[]; has_more: boolean };

export type OnboardResponse = { message: TutorMessage };

export type JobOpenerResponse = { message: TutorMessage | null };

export const UndoFactRequestSchema = z.object({
  previous_text: z.string().min(1).max(300).optional(),
});

export type UndoFactRequest = z.infer<typeof UndoFactRequestSchema>;

export const DeleteMemoryRequestSchema = z.object({
  confirm: z.literal("DELETE"),
});

export type DeleteMemoryRequest = z.infer<typeof DeleteMemoryRequestSchema>;

export type OkResponse = { ok: true };

export type ErrorResponse = { error: string };

export type MemoryPatch =
  | {
      op: "profile";
      summary?: string;
      goals?: string[];
      avoid?: string[];
      skills?: string[];
      settings?: TutorSettings;
      data_consent?: boolean;
      /** What the tutor is focusing on: each list replaces the stored one; the other priorities (bullet ids) are kept. */
      priorities?: { strengths?: string[]; gaps?: string[] };
      day_summary?: string;
      base?: { goals?: string[]; avoid?: string[]; skills?: string[]; strengths?: string[]; gaps?: string[] };
    }
  | { op: "experience.upsert"; experience: Partial<Experience> & { kind: ExperienceKind; title: string } }
  | { op: "experience.delete"; id: string }
  | { op: "fact.upsert"; fact: { id?: string; text: string; experience_id?: string | null } }
  | { op: "fact.delete"; id: string }
  | { op: "facts.fromMaterial"; label: string; facts: { text: string; experience_id?: string | null }[] }
  | { op: "bullet.save"; experience_id: string; text: string }
  | { op: "bullet.update"; id: string; text: string }
  | { op: "bullet.delete"; id: string }
  | { op: "experience.toResume"; id: string; entry_id: string; section_id?: string }
  | { op: "experience.offResume"; id: string; bullets?: string[] }
  | { op: "bullet.toResume"; saved_bullet_id: string; entry_id: string }
  | { op: "bullet.offResume"; bullet_id: string; experience_id: string; text: string }
  | { op: "bullet.unsave"; id: string };

const shortList = z.array(z.string().min(1).max(200)).max(50);
const priorityList = z.preprocess(
  (v) => (Array.isArray(v) ? trimPriorityList(v) : v),
  z.array(z.string().min(1).max(PRIORITY_MAX_CHARS)).max(PRIORITY_MAX_ITEMS),
);
const docId = z.string().min(1).max(64);
const kindSchema = z.enum(["work", "project", "leadership", "education", "other"]);
const nullableText = (max: number) => z.string().max(max).nullable();

const SettingsSchema = z.object({
  brutal: z.boolean().optional(),
  nudges: z.enum(["on", "low", "off"]).optional(),
  consent_asked: z.boolean().optional(),
  build_mode: z.boolean().optional(),
  checkin: z.enum(["on", "off"]).optional(),
  checkin_snoozed_until: z.iso.datetime().optional(),
});

export const MemoryPatchSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("profile"),
    summary: z.string().max(4000).optional(),
    goals: shortList.optional(),
    avoid: shortList.optional(),
    skills: shortList.optional(),
    settings: SettingsSchema.optional(),
    data_consent: z.boolean().optional(),
    priorities: z.object({ strengths: priorityList.optional(), gaps: priorityList.optional() }).strict().optional(),
    day_summary: z.string().max(1000).optional(),
    base: z
      .object({
        goals: shortList.optional(),
        avoid: shortList.optional(),
        skills: shortList.optional(),
        strengths: priorityList.optional(),
        gaps: priorityList.optional(),
      })
      .strict()
      .optional(),
  }),
  z.object({
    op: z.literal("experience.upsert"),
    experience: z.object({
      id: z.uuid().optional(),
      kind: kindSchema,
      title: z.string().min(1).max(120),
      org: nullableText(120).optional(),
      dates: nullableText(60).optional(),
      location: nullableText(120).optional(),
      entry_id: z.string().min(1).max(64).nullable().optional(),
    }),
  }),
  z.object({ op: z.literal("experience.delete"), id: z.uuid() }),
  z.object({
    op: z.literal("fact.upsert"),
    fact: z.object({
      id: z.uuid().optional(),
      text: z.string().min(1).max(300),
      experience_id: z.uuid().nullable().optional(),
    }),
  }),
  z.object({ op: z.literal("fact.delete"), id: z.uuid() }),
  z.object({
    op: z.literal("facts.fromMaterial"),
    label: z.string().trim().min(1).max(80),
    facts: z
      .array(z.object({ text: z.string().min(1).max(400), experience_id: z.uuid().nullable().optional() }))
      .min(1)
      .max(12),
  }),
  z.object({
    op: z.literal("bullet.save"),
    experience_id: z.uuid(),
    text: z.string().min(1).max(400),
  }),
  z.object({ op: z.literal("bullet.update"), id: z.uuid(), text: z.string().min(1).max(400) }),
  z.object({ op: z.literal("bullet.delete"), id: z.uuid() }),
  z.object({
    op: z.literal("experience.toResume"),
    id: z.uuid(),
    entry_id: docId,
    section_id: docId.optional(),
  }),
  z.object({
    op: z.literal("experience.offResume"),
    id: z.uuid(),
    bullets: z.array(z.string().min(1).max(400)).max(100).optional(),
  }),
  z.object({
    op: z.literal("bullet.toResume"),
    saved_bullet_id: z.uuid(),
    entry_id: docId,
  }),
  z.object({
    op: z.literal("bullet.offResume"),
    bullet_id: docId,
    experience_id: z.uuid(),
    text: z.string().min(1).max(400),
  }),
  z.object({
    op: z.literal("bullet.unsave"),
    id: z.uuid(),
  }),
]);

export const _memoryPatchSchemaMatchesType = (p: z.infer<typeof MemoryPatchSchema>): MemoryPatch => p;

export type MemoryResponse = Memory;

const ExperienceKindSchema = z.enum(["work", "project", "leadership", "education", "other"]);

export const ReactRequestSchema = z.object({
  entry_id: z.string().min(1).max(64),
  bullets: z
    .array(
      z.object({
        bullet_id: z.string().min(1).max(64),
        text: z.string().min(1).max(1000),
      }),
    )
    .min(1)
    .max(10),
});

export type ReactRequest = z.infer<typeof ReactRequestSchema>;

export type ReactResponse = { nudged: boolean; message?: TutorMessage };

/** Coarse, anonymous context for a suggestion choice (spec §1.7): no names, companies, schools or numbers. */
export const ChoiceContextSchema = z.object({
  experience_kind: ExperienceKindSchema.optional(),
  role_category: z.string().min(1).max(40).optional(),
  skills: z.array(z.string().min(1).max(40)).max(10).optional(),
});

export type ChoiceContext = z.infer<typeof ChoiceContextSchema>;

export const ChoiceRequestSchema = z
  .object({
    shown: z.array(z.string().min(1).max(400)).min(2).max(4),
    picked: z.number().int().min(0),
    context: ChoiceContextSchema,
  })
  .refine((v) => v.picked < v.shown.length, { path: ["picked"], message: "picked must be an index into shown." });

export type ChoiceRequest = z.infer<typeof ChoiceRequestSchema>;

export type ChoiceResponse = { ok: true };

export type UsageBucket = { used: number; limit: number; remaining: number; resetAt: string | null };

export type TutorUsageBucket = UsageBucket;

/**
 * What GET /api/usage returns. `tutor` is absent when the tutor limits can't be read yet (migration 0013 not run),
 * so the app still shows the other buckets. `available: false` before migration 0004.
 */
export type UsageSummary =
  | {
      available: true;
      heavy: UsageBucket;
      light: UsageBucket;
      tutor?: { hour: UsageBucket; day: UsageBucket };
    }
  | { available: false };
