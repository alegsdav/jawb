/**
 * Request and response shapes of the tutor's API routes (spec §4.4). The routes validate input with these
 * schemas; the client sends and reads these types. Every error response is `{ error: string }`.
 */
import type { UIMessage } from "ai";
import { z } from "zod";
import type { TutorActionResult } from "./actions";
import type { Experience, ExperienceKind, Memory, TutorMessage, TutorSettings } from "./types";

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
 * (TutorActionResult), keyed by the action's id so the client can update it in place.
 */
export type TutorUIMessage = UIMessage<unknown, { action: TutorActionResult }>;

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
  before: z.iso.datetime().optional(),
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
    }
  | { op: "experience.upsert"; experience: Partial<Experience> & { kind: ExperienceKind; title: string } }
  | { op: "experience.delete"; id: string }
  | { op: "fact.upsert"; fact: { id?: string; text: string; experience_id?: string | null } }
  | { op: "fact.delete"; id: string }
  | { op: "bullet.save"; experience_id: string; text: string }
  | { op: "bullet.delete"; id: string };

const shortList = z.array(z.string().min(1).max(200)).max(50);
const kindSchema = z.enum(["work", "project", "leadership", "education", "other"]);
const nullableText = (max: number) => z.string().max(max).nullable();

const SettingsSchema = z.object({
  brutal: z.boolean().optional(),
  nudges: z.enum(["on", "low", "off"]).optional(),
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
]);

// Compile-time check: whatever the schema accepts is a valid MemoryPatch.
export const _memoryPatchSchemaMatchesType = (p: z.infer<typeof MemoryPatchSchema>): MemoryPatch => p;

/** GET and PATCH /api/tutor/memory return the whole memory. */
export type MemoryResponse = Memory;
