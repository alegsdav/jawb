/**
 * Request and response shapes of the tutor's API routes (spec §4.4). The routes validate input with these
 * schemas; the client sends and reads these types. Every error response is `{ error: string }`.
 */
import type { UIMessage } from "ai";
import { z } from "zod";
import type { TutorActionResult } from "./actions";
import { PRIORITY_MAX_CHARS, PRIORITY_MAX_ITEMS, trimPriorityList } from "./priorities";
import type { Experience, ExperienceKind, Memory, RejectedSave, TutorMessage, TutorSettings } from "./types";

/** The quick-reply chips (spec §2 catalogue, id → label): forgotten "Find experiences I'm forgetting", thin "I don't have much experience", new_entry "Add a new experience", numbers "Add numbers to my bullets", no_metrics "I don't have any metrics", hit_harder "Make this bullet hit harder", deeper "Go deeper on this experience", keep "Is this worth keeping?", top3 "What are my top 3 fixes?", cut "What should I cut to fit one page?", ai_sounding "Does this sound AI-written?", brutal "Be brutally honest". */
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
] as const;

export type ChipId = (typeof CHIP_IDS)[number];

export const ChipIdSchema = z.enum(CHIP_IDS);

/**
 * The UI message the tutor streams: text parts are the reply; each `data-action` part is one validated action
 * (TutorActionResult), keyed by the action's id so the client can update it in place. A `data-rejected` part is a memory
 * write the server refused ("Couldn't save: ..."), so the student sees that nothing was saved.
 */
export type TutorUIMessage = UIMessage<unknown, { action: TutorActionResult; rejected: RejectedSave }>;

/** POST /api/tutor/message. The reply is an AI SDK UI message stream (text parts + data-action parts). */
export const MessageRequestSchema = z.object({
  text: z.string().min(1).max(2000),
  chip: ChipIdSchema.optional(),
  focus: z
    .object({
      bullet_id: z.string().min(1).max(64).optional(),
      entry_id: z.string().min(1).max(64).optional(),
    })
    .optional(),
});

export type MessageRequest = z.infer<typeof MessageRequestSchema>;

/** GET /api/tutor/thread?before=<iso>&limit=50 (limit defaults to 50 and is capped at 50 on the server). */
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

/** POST /api/tutor/onboard. Idempotent: returns the existing opener once the student is onboarded. */
export type OnboardResponse = { message: TutorMessage };

/** Body of POST /api/tutor/facts/[id]/undo. Omit previous_text to delete a just-saved fact. */
export const UndoFactRequestSchema = z.object({
  previous_text: z.string().min(1).max(300).optional(),
});

export type UndoFactRequest = z.infer<typeof UndoFactRequestSchema>;

/** DELETE /api/tutor/memory: typed confirmation. */
export const DeleteMemoryRequestSchema = z.object({
  confirm: z.literal("DELETE"),
});

export type DeleteMemoryRequest = z.infer<typeof DeleteMemoryRequestSchema>;

export type OkResponse = { ok: true };

export type ErrorResponse = { error: string };

/** PATCH /api/tutor/memory: one change to the student's memory. Each op is a separate request. */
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
      /** Today's note: replaces it; "" clears it. */
      day_summary?: string;
    }
  | { op: "experience.upsert"; experience: Partial<Experience> & { kind: ExperienceKind; title: string } }
  | { op: "experience.delete"; id: string }
  | { op: "fact.upsert"; fact: { id?: string; text: string; experience_id?: string | null } }
  | { op: "fact.delete"; id: string }
  | { op: "bullet.save"; experience_id: string; text: string }
  | { op: "bullet.delete"; id: string }
  /**
   * v2.5 §2: an experience goes onto the resume at `entry_id` (the new entry's paragraph id). `section_id` is for the
   * client's bookkeeping; the server does not use it.
   */
  | { op: "experience.toResume"; id: string; entry_id: string; section_id?: string }
  /** v2.5 §2: an experience comes off the resume (kept in About Me); `bullets` are its removed bullets' text, kept as saved bullets. */
  | { op: "experience.offResume"; id: string; bullets?: string[] }
  /** v2.5 §2: a saved bullet goes onto the resume under `entry_id` (the saved bullet is then removed from About Me). */
  | { op: "bullet.toResume"; saved_bullet_id: string; entry_id: string }
  /** v2.5 §2: a resume bullet goes off the resume and is kept as a saved bullet of `experience_id` with its `text`. */
  | { op: "bullet.offResume"; bullet_id: string; experience_id: string; text: string }
  /**
   * v2.5 §2 (Undo of bullet.offResume): the saved copy that the bullet.offResume created (`id`) leaves About Me. The text
   * form (`experience_id` + `text`, every copy of the text) is the older form, kept for compatibility.
   */
  | { op: "bullet.unsave"; id?: string; experience_id?: string; text?: string };

const shortList = z.array(z.string().min(1).max(200)).max(50);
/**
 * A priority list (strengths, gaps). Model-written, so items can run long: trimmed and empties dropped, then at most
 * PRIORITY_MAX_ITEMS items of up to PRIORITY_MAX_CHARS characters each. Writers clamp to these limits (priorities.ts).
 */
const priorityList = z.preprocess(
  (v) => (Array.isArray(v) ? trimPriorityList(v) : v),
  z.array(z.string().min(1).max(PRIORITY_MAX_CHARS)).max(PRIORITY_MAX_ITEMS),
);
/** A paragraph id on the master (8+ characters) or another short id. */
const docId = z.string().min(1).max(64);
const kindSchema = z.enum(["work", "project", "leadership", "education", "other"]);
const nullableText = (max: number) => z.string().max(max).nullable();

const SettingsSchema = z.object({
  brutal: z.boolean().optional(),
  nudges: z.enum(["on", "low", "off"]).optional(),
  consent_asked: z.boolean().optional(),
  build_mode: z.boolean().optional(),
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
    op: z.literal("bullet.save"),
    experience_id: z.uuid(),
    text: z.string().min(1).max(400),
  }),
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
    id: z.uuid().optional(),
    experience_id: z.uuid().optional(),
    text: z.string().min(1).max(400).optional(),
  }),
]);

// Compile-time check: whatever the schema accepts is a valid MemoryPatch.
export const _memoryPatchSchemaMatchesType = (p: z.infer<typeof MemoryPatchSchema>): MemoryPatch => p;

/** GET and PATCH /api/tutor/memory return the whole memory. */
export type MemoryResponse = Memory;

// ---------------------------------------------------------------------------------------------------------------
// v2 contracts (spec v2 §2). Nudges, suggestion-choice logging and the usage summary with the tutor bucket.

const ExperienceKindSchema = z.enum(["work", "project", "leadership", "education", "other"]);

/**
 * POST /api/tutor/react: the bullets of one entry that changed materially after the student stopped typing
 * (only those are re-checked). Each bullet is sent with its current text. Max 10 bullets per entry.
 */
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

/**
 * Response of POST /api/tutor/react. `message` is present only when a nudge was posted (then `nudged` is true);
 * it is the TutorMessage the Tutor tab appends quietly.
 */
export type ReactResponse = { nudged: boolean; message?: TutorMessage };

/** Coarse, anonymous context for a suggestion choice (spec §1.7): no names, companies, schools or numbers. */
export const ChoiceContextSchema = z.object({
  experience_kind: ExperienceKindSchema.optional(),
  role_category: z.string().min(1).max(40).optional(),
  skills: z.array(z.string().min(1).max(40)).max(10).optional(),
});

export type ChoiceContext = z.infer<typeof ChoiceContextSchema>;

/**
 * POST /api/tutor/choice: one opt-in pick. `shown` are the example bullets the student saw (2 to 4), `picked`
 * is the index of the one they chose and must point into `shown`.
 */
export const ChoiceRequestSchema = z
  .object({
    shown: z.array(z.string().min(1).max(400)).min(2).max(4),
    picked: z.number().int().min(0),
    context: ChoiceContextSchema,
  })
  .refine((v) => v.picked < v.shown.length, { path: ["picked"], message: "picked must be an index into shown." });

export type ChoiceRequest = z.infer<typeof ChoiceRequestSchema>;

export type ChoiceResponse = { ok: true };

/** One AI usage bucket (analyses, quick actions, tutor messages). `resetAt` is when a full bucket frees up, or null. */
export type UsageBucket = { used: number; limit: number; remaining: number; resetAt: string | null };

/** Alias kept for existing imports: the tutor's buckets have the same shape as the others (spec §1.6). */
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
