import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateText,
  isStepCount,
  toUIMessageStream,
  tool,
  streamText,
  type EmbeddingModel,
  type InferUIMessageChunk,
  type LanguageModel,
  type LanguageModelUsage,
} from "ai";
import { NextResponse } from "next/server";
import { z, type ZodType } from "zod";
import type { Meter } from "../aiBudget";
import { AiBudgetError, budgetErrorResponse } from "../aiBudget";
import { AI_CREDITS_MESSAGE, isProviderOutOfCredits } from "../aiErrors";
import { normalizeMasterAnalysis } from "../analysis";
import { clampPriorityList } from "./priorities";
import type { TokenUsage } from "../gemini";
import { bulletTextMap, isEmptyResume, resumeDoc, resumeToPromptText } from "../resume";
import { outlineFromDoc } from "../doc/outline";
import type { Fact, Resume } from "../types";
import { formatFacts, masterReviewPrompt } from "../prompts";
import {
  ACTION_TOOL_SCHEMAS,
  STRUCTURAL_TYPES,
  TutorActionSchema,
  isStructuralAction,
  uniqueSources,
  type ActionName,
  type CreateExperience,
  type TutorActionResult,
} from "./actions";
import type { SaveTutorFactInput } from "./memory";
import type { MessageRequest, TutorUIMessage } from "./api-contract";
import {
  fullValidate,
  structuralGate,
  structuralNote,
  structuralRemovals,
  structuralTargets,
  type GuardContext,
  type NoteNames,
} from "./guard";
import { asksForEdit } from "./editIntent";
import { embedText } from "./embed";
import { bulletEntryMap, fillTargetFromFocus } from "./targets";
import { stripTagTokens } from "./richText";
import {
  BUILD_OPENER,
  HISTORY_LIMIT,
  SUMMARY_RULES,
  TUTOR_RULES,
  buildTutorContext,
  fullMemoryTokens,
  newNonce,
  openerPrompt,
  summaryPrompt,
} from "./prompt";
import {
  bulletsForEntry,
  ensureExperienceVectors,
  experienceEmbeddingText,
  linkDecision,
  pendingLinkFrom,
  type ExperienceVector,
  type LinkCandidate,
} from "./autolink";
import { tutorConfig, type TutorConfig } from "./config";
import { isBuildDone, isBuildMode } from "../resumeTemplate";
import type { RetrievalOptions } from "./retrieval";
import type { Experience, RejectedSave, TutorMessage, TutorPriorities, TutorProfile, TutorSettings, TutorStoredAction } from "./types";
import { masterIdsOf } from "./masterIds";
import { SAVE_CLAIM_NOTE, claimsSave, isMemoryWrite, plainSaveReason } from "./honesty";
import { visibleFacts } from "./visibleFacts";

/**
 * The tutor's model calls and writes, behind one injected interface (spec §5B). The Supabase implementation is in
 * runtimeStore.ts. Ownership: every fact and experience the model may name is in the rows `loadContext` returns,
 * and those rows are read under RLS, so "owned" means "present in loadContext".
 */

export const TUTOR_MIGRATION_MESSAGE =
  "The Resume Tutor's database tables are missing. Run supabase/migrations/0012_tutor.sql in the Supabase SQL editor, then try again.";
const STREAM_ERROR_MESSAGE = "The tutor hit a problem. Try again.";

/**
 * The text a failed tutor reply shows. A provider billing or quota refusal gets the out-of-credits sentence; anything
 * else keeps the generic one. The app's own budget refusal (AiBudgetError) is not a provider error, so it stays generic.
 */
export function tutorStreamErrorText(e: unknown): string {
  if (!(e instanceof AiBudgetError) && isProviderOutOfCredits(e)) return AI_CREDITS_MESSAGE;
  return STREAM_ERROR_MESSAGE;
}
/** A rolling day summary is written every this many user messages today. */
export const SUMMARY_EVERY = 10;
const MAX_STEPS = 3;
const MAX_CONTENT = 20000;

/** A request the student got wrong (400). */
export class TutorInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TutorInputError";
  }
}

/** Another first-run request is still writing the opener (409). */
export class TutorBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TutorBusyError";
  }
}

/** A tutor table or column is missing: migration 0012 hasn't run (503). */
export class TutorSchemaMissingError extends Error {
  constructor() {
    super(TUTOR_MIGRATION_MESSAGE);
    this.name = "TutorSchemaMissingError";
  }
}

export type TutorBudgetAction = "tutor_message" | "tutor_onboard";

export type TutorContextData = {
  profile: TutorProfile;
  /** Today's rolling summary (tutor_profile.day_summary, "" when none). */
  daySummary: string;
  /** How many user messages the student has sent today, this one included. */
  todayUserTurns: number;
  experiences: Experience[];
  /** All of the student's facts (active and not). */
  facts: Fact[];
  /** The master resume. */
  master: Resume;
  /** Recent messages, oldest first. Only the last 20 are used. */
  history: TutorMessage[];
};

/** A message to persist. Assistant messages keep their validated actions as TutorActionResult (with id and applied). */
export type NewMessage = { role: "user" | "assistant"; content: string; actions: TutorStoredAction[] };

export type TutorDeps = {
  loadContext(): Promise<TutorContextData>;
  saveMessage(message: NewMessage): Promise<TutorMessage>;
  /** The first assistant message of the thread (the opener), or null. */
  findOpener(): Promise<TutorMessage | null>;
  /**
   * Saves a fact the student stated (memory.ts saveTutorFact: ownership checks, dedupe, the message_id). A duplicate
   * returns the existing fact with duplicate: true and writes nothing. `embed` gives a new fact its vector.
   */
  saveFact(input: SaveTutorFactInput, embed?: (text: string) => Promise<number[]>): Promise<{ fact: Fact; duplicate: boolean }>;
  updateFact(fact_id: string, text: string): Promise<Fact>;
  /** Attaches a fact to one of the student's experiences; entry_id is that experience's master entry (null if none). */
  linkFact(fact_id: string, experience_id: string, entry_id: string | null): Promise<Fact>;
  /**
   * The stored embeddings of the student's facts and experiences (by id). Optional: absent means there are no vectors,
   * so no auto-link and no similarity retrieval (the turn still works).
   */
  loadVectors?(): Promise<{ facts: Map<string, number[]>; experiences: Map<string, number[]> }>;
  /** Stores an experience's embedding, computed lazily before auto-linking. Optional, like loadVectors. */
  saveExperienceVector?(experience_id: string, vector: number[]): Promise<void>;
  createExperience(experience: CreateExperience): Promise<Experience>;
  setGoals(goals: string[]): Promise<void>;
  /** Merges into tutor_profile.settings. */
  setSettings(settings: TutorSettings): Promise<void>;
  setDaySummary(summary: string): Promise<void>;
  /**
   * Atomic check-and-set: sets onboarded_at to now where it is null. True only for the caller that set it (the
   * first-run claim). Run before the review, so two first runs can't both do the work.
   */
  claimOnboarding(): Promise<boolean>;
  /** Undoes a claim whose first run failed, so the next attempt can run it again. */
  releaseOnboarding(): Promise<void>;
  /** Stores the priorities of a finished first run (onboarded_at was set by the claim). */
  completeOnboarding(priorities: TutorPriorities): Promise<void>;
  /** Runs fn inside the AI budget for `action` (aiBudget.withAiBudget). Resolves when fn does. */
  withBudget<T>(action: TutorBudgetAction, fn: (meter: Meter) => Promise<T>): Promise<T>;
};

export type TurnOptions = {
  /**
   * Registers background work to run after the response (Next's after()). It is called synchronously, before the
   * response is returned, and its task waits for the turn to finish. Default: run it as soon as the turn finishes.
   */
  schedule?: (task: () => Promise<void>) => void;
  /** Embedding model for new facts (default: Gemini). */
  embedder?: EmbeddingModel;
  /** Tunables (default: tutorConfig() from the environment). */
  config?: TutorConfig;
  turnId?: string;
  /**
   * Called for each action the pipeline dropped, with the raw tool input and the reason. Never shown to the student;
   * the evals use it to check that rejected actions never reach the client.
   */
  onRejected?: (r: { raw: unknown; reason: string }) => void;
};

/** The model the tutor uses: GEMINI_MODEL, like the rest of the app. Created lazily, so importing this is free. */
export function tutorModel(): LanguageModel {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  return google(process.env.GEMINI_MODEL || "gemini-4-hydrogen");
}

/** Actions whose card is the reply: once one is ACCEPTED, the turn ends (see stopWhen in runTutorTurn). */
export const DISPLAY_ONLY_TOOLS = ["propose_edit", "show_examples", "ask_question"] as const;

/** What the model is told after a rejected call: how to retry, or to skip it. */
export const isDisplayOnly = (name: string): boolean => (DISPLAY_ONLY_TOOLS as readonly string[]).includes(name);

const RETRY_HINT ="Retry with an id copied exactly from RESUME ([b:ID] or [e:ID]) or MEMORY, or leave this action out and say so.";

/** The thinking budget for chat turns (providerOptions.google.thinkingConfig). Default 512; TUTOR_THINKING_BUDGET overrides. */
export const DEFAULT_TUTOR_THINKING_BUDGET = 512;
export function tutorThinkingBudget(env: Record<string, string | undefined> = process.env): number {
  const raw = env.TUTOR_THINKING_BUDGET?.trim();
  if (!raw) return DEFAULT_TUTOR_THINKING_BUDGET;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_TUTOR_THINKING_BUDGET;
}

/** The provider model object of the v4 spec (LanguageModel is a union over the spec versions). */
type ObjectModel = Extract<Exclude<LanguageModel, string>, { specificationVersion: "v4" }>;
type ModelStreamOptions = Parameters<ObjectModel["doStream"]>[0];
type ModelStreamResult = Awaited<ReturnType<ObjectModel["doStream"]>>;
type ModelStreamPart = ModelStreamResult["stream"] extends ReadableStream<infer P> ? P : never;

let thinkingIgnoredLogged = false;

/** True when an error says the provider rejected the thinking config: its message names thinking, or it is a 400. */
export function isThinkingRejection(error: unknown): boolean {
  const e = (error ?? {}) as { message?: unknown; statusCode?: unknown };
  const message = typeof e.message === "string" ? e.message : String(error);
  return /thinking/i.test(message) || /INVALID_ARGUMENT/.test(message) || e.statusCode === 400;
}

/** The call options without thinkingConfig, or null when they carry none (nothing to retry without). */
function withoutThinkingConfig(options: ModelStreamOptions): ModelStreamOptions | null {
  const po = options.providerOptions;
  if (!po?.google || !("thinkingConfig" in po.google)) return null;
  const google = { ...po.google } as Record<string, unknown>;
  delete google.thinkingConfig;
  const providerOptions = { ...po };
  if (Object.keys(google).length) providerOptions.google = google as typeof po.google;
  else delete providerOptions.google;
  return { ...options, providerOptions };
}

/** Reads the stream until the first text, tool call, finish or error. A thinking rejection before any output is a retry. */
async function peekForRejection(
  stream: ReadableStream<ModelStreamPart>,
): Promise<{ retry: true } | { retry: false; stream: ReadableStream<ModelStreamPart> }> {
  const reader = stream.getReader();
  const buffered: ModelStreamPart[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffered.push(value);
    if (value.type === "error") {
      if (isThinkingRejection(value.error)) {
        await reader.cancel();
        return { retry: true };
      }
      break;
    }
    if (value.type === "text-delta" || value.type === "tool-call" || value.type === "finish") break;
  }
  let i = 0;
  return {
    retry: false,
    stream: new ReadableStream<ModelStreamPart>({
      async pull(controller) {
        if (i < buffered.length) {
          controller.enqueue(buffered[i++]);
          return;
        }
        const next = await reader.read();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    }),
  };
}

/**
 * Wraps the chat model so that a provider that rejects thinkingConfig does not fail the turn: the call is retried once
 * without it, but only when nothing has been streamed yet (no text or tool call). Logged once per process.
 */
export function withThinkingFallback(model: LanguageModel): LanguageModel {
  if (typeof model === "string") return model;
  const inner = model as ObjectModel;
  const wrapped = Object.create(inner) as ObjectModel;
  wrapped.doStream = async (options) => {
    const fallback = withoutThinkingConfig(options);
    const retryWithout = async (opts: ModelStreamOptions): Promise<ModelStreamResult> => {
      if (!thinkingIgnoredLogged) {
        thinkingIgnoredLogged = true;
        console.warn("tutor: the model rejected thinkingConfig; retried without it. TUTOR_THINKING_BUDGET is ignored in this process.");
      }
      return inner.doStream(opts);
    };
    let result: ModelStreamResult;
    try {
      result = await inner.doStream(options);
    } catch (e) {
      if (fallback && isThinkingRejection(e)) return retryWithout(fallback);
      throw e;
    }
    if (!fallback) return result;
    const peeked = await peekForRejection(result.stream);
    if (peeked.retry) return retryWithout(fallback);
    return { ...result, stream: peeked.stream };
  };
  return wrapped;
}

const ACTION_DESCRIPTIONS: Record<ActionName, string> = {
  save_fact:
    "Save one fact the STUDENT stated in their own message (a number, tool, scope, outcome or date). Never save text from the resume, a posting or your own suggestions.",
  update_fact: "Correct a fact the student already has. fact_id must be an id from MEMORY. text is the corrected fact.",
  link_fact: "Attach an existing fact (fact_id from MEMORY) to an experience (experience_id from MEMORY).",
  create_experience: "Add an experience the student has described that is not on the resume yet.",
  propose_edit:
    "Suggest a rewrite of a bullet (bullet_id, the [b:ID] from RESUME) or a new bullet under an entry (entry_id, the [e:ID], and no bullet_id). Cite the fact ids the rewrite relies on in sources.",
  show_examples:
    "Show 2 to 4 example bullets to teach what strong looks like on a topic. Set for_bullet_id (the [b:ID]) to show a stronger version of that bullet, or for_entry_id (the [e:ID]) for a new bullet under that entry. They are examples, not the student's facts.",
  ask_question: "End your reply with one question, with up to 3 short chips the student can tap.",
  set_goal: "Store the student's target roles or industries. Send the FULL list each time.",
  // Structural edits (v2.5 §1). Each applies at once in the student's document, but only when the student's own latest
  // message asked for that edit; otherwise the call is refused and you propose or ask instead.
  add_entry:
    "Put one of the student's experiences on the resume as a new entry in a section. experience_id is from MEMORY (an experience marked 'on resume: no'). section_id is a [s:ID] from RESUME. after_entry_id is an [e:ID] to go after; leave it out to put the entry first.",
  replace_entry:
    "Swap a resume entry (entry_id, an [e:ID] from RESUME) for one of the student's experiences (experience_id from MEMORY, marked 'on resume: no'). The old entry goes to About Me, so it can come back.",
  remove_entry:
    "Take an entry (entry_id, an [e:ID] from RESUME) off the resume. It is kept in About Me, so nothing is lost.",
  move_entry: "Move an entry (entry_id, an [e:ID] from RESUME) one place up or down within its section. direction is \"up\" or \"down\".",
  add_bullet:
    "Add a bullet to an entry (entry_id, an [e:ID]). With after_bullet_id (a [b:ID] of that entry) it goes after that bullet; otherwise at the end. For a rewrite of an existing bullet, use propose_edit instead.",
  remove_bullet: "Remove a bullet (bullet_id, a [b:ID] from RESUME). It is kept in About Me as a saved bullet, so it can come back.",
  reorder_bullets:
    "Reorder an entry's bullets: bullet_ids lists every current [b:ID] of that entry, each once, in the new order.",
  edit_entry:
    "Change an entry's title, org, dates or location (entry_id, an [e:ID] from RESUME). Give only the fields that change.",
};

/** The student's experiences and the master's entries, sections and bullets by id, as the chat note names them. */
function noteNamesFor(master: Resume, experiences: Experience[]): NoteNames {
  const entries = new Map<string, string>();
  const sections = new Map<string, string>();
  const bulletEntry = new Map<string, string>();
  for (const sec of outlineFromDoc(resumeDoc(master)).sections) {
    sections.set(sec.id, sec.title);
    for (const it of sec.items) {
      entries.set(it.id, it.title);
      for (const b of it.bullets) bulletEntry.set(b.id, it.title);
    }
  }
  const exps = new Map(experiences.map((e) => [e.id, e.title]));
  return {
    entry: (id) => entries.get(id),
    section: (id) => sections.get(id),
    experience: (id) => exps.get(id),
    bulletEntry: (id) => bulletEntry.get(id),
  };
}

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  promise.catch(() => {}); // a rejection nobody awaits is not an unhandled error
  return { promise, resolve, reject };
}

const today = () => new Date().toISOString().slice(0, 10);

function meterUsage(u: LanguageModelUsage): TokenUsage {
  const promptTokens = u.inputTokens ?? 0;
  const outputTokens = u.outputTokens ?? 0;
  return {
    promptTokens,
    outputTokens,
    totalTokens: u.totalTokens ?? promptTokens + outputTokens,
    cachedTokens: u.inputTokenDetails?.cacheReadTokens ?? 0,
  };
}

/** The validation context: the student's own ids, and the master's paragraph ids and bullet texts. */
function guardContext(ctx: TutorContextData): GuardContext {
  return {
    ownedFactIds: new Set(ctx.facts.map((f) => f.id)),
    ownedExperienceIds: new Set(ctx.experiences.map((e) => e.id)),
    ...masterIdsOf(ctx.master),
    factsById: new Map(ctx.facts.map((f) => [f.id, f])),
    bulletTexts: bulletTextMap(ctx.master),
  };
}

type TurnState = { todayUserTurns: number; recent: { role: "user" | "assistant"; content: string }[] };

/** Background work after a turn: the rolling day summary every SUMMARY_EVERY turns. */
export async function afterTurn(deps: TutorDeps, model: LanguageModel, s: TurnState, previousSummary: string) {
  // The day summary is a model call, so it is metered like a turn.
  const summaryDue = s.todayUserTurns > 0 && s.todayUserTurns % SUMMARY_EVERY === 0;
  if (!summaryDue) return;
  await deps
    .withBudget("tutor_message", async (meter) => {
      const nonce = newNonce();
      const transcript = s.recent.slice(-HISTORY_LIMIT).map((m) => `${m.role === "user" ? "Student" : "Tutor"}: ${m.content}`).join("\n");
      const r = await generateText({
        model,
        system: SUMMARY_RULES,
        prompt: summaryPrompt({ previous: previousSummary, transcript, nonce }),
      });
      meter.add(meterUsage(r.totalUsage));
      await deps.setDaySummary(r.text.trim().slice(0, 1000));
    })
    .catch((e) => console.warn("tutor: day summary skipped:", e));
}

/** A pass-through that calls `done` once its input has ended (the model's stream, read to the end). */
export function onFlushed<T>(done: () => void): TransformStream<T, T> {
  return new TransformStream<T, T>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
    },
    flush() {
      done();
    },
  });
}

/** UI chunks that may reach the client from the model's stream: text and step/finish boundaries, never tool parts. */
const CLIENT_SAFE_CHUNKS = new Set(["start", "finish", "start-step", "finish-step", "text-start", "text-delta", "text-end", "error", "abort"]);

/**
 * Drops every chunk the client must not see from the SDK's stream: tool-input/tool-output parts carry the model's raw,
 * unvalidated tool calls. Validated actions reach the client only as our own data-action parts.
 */
type ClientChunk = InferUIMessageChunk<TutorUIMessage>;
export function onlyClientSafeChunks(): TransformStream<ClientChunk, ClientChunk> {
  return new TransformStream({
    transform(chunk, controller) {
      if (CLIENT_SAFE_CHUNKS.has(chunk.type)) controller.enqueue(chunk);
    },
  });
}

/** Normalised text of a segment, for comparing segments: case, spacing and ends do not count. */
const segmentKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Drops a text segment that repeats an earlier one in the same turn (B11: the model said the same sentence again after
 * a tool call). Empty segments are dropped too. Returns the segments to keep, in order.
 */
/**
 * The text saved to tutor_messages for a reply: each step's text with repeats dropped, joined, with pseudo-XML tag
 * tokens removed (the reply is plain text), and capped. The stream is not touched; the render strips them too.
 */
export function savedReplyText(stepTexts: string[]): string {
  return stripTagTokens(dedupeSegments(stepTexts).join("\n\n")).slice(0, MAX_CONTENT);
}

export function dedupeSegments(texts: string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const t of texts) {
    const k = segmentKey(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    kept.push(t.trim());
  }
  return kept;
}

/**
 * The stream-side guard for dedupeSegments. A text segment is held back only while its text so far is a prefix of an
 * earlier segment of the turn: that is the only way it can still turn out to be a repeat. As soon as it diverges, the
 * held chunks are flushed and the rest streams live. At its end, a segment that is an exact repeat is dropped (start,
 * deltas and end); any other segment was already shown when it diverged, or is shown now. Every other chunk passes
 * straight through. Each segment's text is recorded when it ends, so a later repeat of it is caught.
 */
export function dropRepeatedTextSegments(): TransformStream<ClientChunk, ClientChunk> {
  /** Normalised text of the segments that have ended in this turn. */
  const seen = new Set<string>();
  /** Segments still held back: their chunks and text so far. */
  const held = new Map<string, { chunks: ClientChunk[]; text: string }>();
  /** Segments that were released and are streaming: their text so far. */
  const live = new Map<string, string>();
  /** Could this text still turn out to be a repeat? True while it is a prefix of an earlier segment. */
  const mayRepeat = (text: string) => {
    const k = segmentKey(text);
    for (const s of seen) if (s.startsWith(k)) return true;
    return false;
  };
  /** Stops holding a segment: its chunks so far go out now, and the rest of it streams live. */
  const release = (id: string, controller: TransformStreamDefaultController<ClientChunk>) => {
    const seg = held.get(id);
    if (!seg) return;
    held.delete(id);
    live.set(id, seg.text);
    for (const c of seg.chunks) controller.enqueue(c);
  };
  return new TransformStream({
    transform(chunk, controller) {
      if (chunk.type === "text-start") {
        held.set(chunk.id, { chunks: [chunk], text: "" });
      } else if (chunk.type === "text-delta") {
        const seg = held.get(chunk.id);
        if (seg) {
          seg.chunks.push(chunk);
          seg.text += chunk.delta;
          if (!mayRepeat(seg.text)) release(chunk.id, controller);
        } else if (live.has(chunk.id)) {
          live.set(chunk.id, live.get(chunk.id)! + chunk.delta);
          controller.enqueue(chunk);
        } else {
          controller.enqueue(chunk);
        }
      } else if (chunk.type === "text-end") {
        const seg = held.get(chunk.id);
        if (seg) {
          // Still held: its text never diverged. An exact repeat (or an empty segment) is dropped whole.
          held.delete(chunk.id);
          const k = segmentKey(seg.text);
          if (!k || seen.has(k)) return;
          seen.add(k);
          for (const c of seg.chunks) controller.enqueue(c);
          controller.enqueue(chunk);
        } else if (live.has(chunk.id)) {
          const k = segmentKey(live.get(chunk.id)!);
          live.delete(chunk.id);
          if (k) seen.add(k);
          controller.enqueue(chunk);
        } else {
          controller.enqueue(chunk);
        }
      } else {
        controller.enqueue(chunk);
      }
    },
    flush(controller) {
      // A stream that ends mid-segment: whatever is still held and not a repeat goes out, as it was.
      for (const [id, seg] of held) {
        const k = segmentKey(seg.text);
        if (k && !seen.has(k)) for (const c of seg.chunks) controller.enqueue(c);
        held.delete(id);
      }
    },
  });
}

/**
 * The one place a fact is written: the store's saveTutorFact (ownership, dedupe, message_id). A duplicate comes back as
 * the existing fact with duplicate: true, so the student sees "Remembered" and no second row is written.
 */
export function persistNewFact(
  deps: TutorDeps,
  f: SaveTutorFactInput,
  embed?: (text: string) => Promise<number[]>,
): Promise<{ fact: Fact; duplicate: boolean }> {
  return deps.saveFact(f, embed);
}

/** The stored vectors of one turn (empty maps when the store has none). */
type TurnVectors = { facts: Map<string, number[]>; experiences: Map<string, number[]> };

/** The vectors from the store, or empty maps when there is no store support or it fails (the turn carries on). */
async function loadVectorsOrEmpty(deps: TutorDeps): Promise<TurnVectors> {
  const empty = (): TurnVectors => ({ facts: new Map(), experiences: new Map() });
  if (!deps.loadVectors) return empty();
  try {
    return await deps.loadVectors();
  } catch (e) {
    console.warn("tutor: loading the stored vectors failed:", e);
    return empty();
  }
}

/** The embedding of the student's message, or null when it fails (retrieval then ranks facts by recency). */
async function embedQuery(text: string, embedder: EmbeddingModel | undefined): Promise<number[] | null> {
  try {
    return await embedText(text, embedder);
  } catch (e) {
    console.warn("tutor: embedding the message failed:", e);
    return null;
  }
}

/** The question an auto-link "ask" card shows: the candidates' titles as chips, plus "Something else". */
function askAboutLink(turnId: string, fact: Fact, candidates: LinkCandidate[]): TutorActionResult | undefined {
  const question = candidates.length === 1 ? `Is this from your ${candidates[0].title}?` : "Which experience is this from?";
  const parsed = TutorActionSchema.safeParse({
    type: "ask_question",
    question,
    chips: [...candidates.map((c) => c.title.slice(0, 60)), "Something else"],
  });
  if (!parsed.success) return undefined;
  return { id: `${turnId}:link:${fact.id}`, action: parsed.data, applied: { fact, link_candidates: candidates } };
}

/** The experience the student's selection belongs to: an entry's own, or a bullet's entry. Null when none. */
function experienceIdForFocus(
  focus: { entry_id?: string; bullet_id?: string } | undefined,
  entryOfBullet: Map<string, string>,
  experiences: Experience[],
): string | null {
  if (!focus) return null;
  const entryId = focus.entry_id ?? (focus.bullet_id ? entryOfBullet.get(focus.bullet_id) : undefined);
  if (!entryId) return null;
  return experiences.find((e) => e.entry_id === entryId)?.id ?? null;
}

/**
 * One student message: persists it, streams the reply, runs each validated action, and persists the reply.
 * Resolves with the response once the AI budget has accepted the call (a refused call rejects with AiBudgetError).
 * The budget call stays open until the stream has finished, so the usage is counted once, at the end.
 */
export function runTutorTurn(deps: TutorDeps, input: MessageRequest, model: LanguageModel, opts: TurnOptions = {}): Promise<Response> {
  const ready = deferred<Response>();
  const finished = deferred<TurnState & { previousSummary: string }>();
  const turnId = opts.turnId ?? globalThis.crypto.randomUUID();
  const schedule = opts.schedule ?? ((task) => void task().catch((e) => console.warn("tutor: background work failed:", e)));
  schedule(async () => {
    const s = await finished.promise.catch(() => null);
    if (s) await afterTurn(deps, model, s, s.previousSummary);
  });

  deps
    .withBudget("tutor_message", async (meter) => {
      // The student's message is saved first, so a failed reply still leaves the message in the thread.
      const userMsg = await deps.saveMessage({ role: "user", content: input.text, actions: [] });
      const loaded = await deps.loadContext();
      let profile = loaded.profile;
      if (input.chip === "brutal" && !profile.settings.brutal) {
        await deps.setSettings({ brutal: true });
        profile = { ...profile, settings: { ...profile.settings, brutal: true } };
      }
      // Build mode (resumeTemplate.ts): on while the template still has placeholders and the student hasn't said they're
      // done. The flag is cleared once it ends, so a later placeholder never brings it back by itself.
      let buildMode = isBuildMode(profile.settings, loaded.master);
      if (buildMode && isBuildDone(input.text)) buildMode = false;
      if (!buildMode && profile.settings.build_mode) {
        await deps.setSettings({ build_mode: false });
        profile = { ...profile, settings: { ...profile.settings, build_mode: false } };
      }
      const history = loaded.history.filter((m) => m.id !== userMsg.id);
      const focus = resolveFocus(input.focus, loaded.master);
      const entryOfBullet = bulletEntryMap(loaded.master);
      const guard = guardContext(loaded);
      // A fact must be traceable to the student's own words: this message and their last few.
      guard.userTexts = [
        input.text,
        ...loaded.history.filter((m) => m.role === "user").slice(-3).map((m) => m.content),
      ];
      const cfg = opts.config ?? tutorConfig();
      // The stored vectors, loaded at most once per turn (retrieval and auto-link both read them).
      let vectorsLoad: Promise<TurnVectors> | null = null;
      const loadVectorsCached = () => (vectorsLoad ??= loadVectorsOrEmpty(deps));
      // Over the budget, the memory is retrieved: the message is embedded once and the vectors rank what to keep.
      let retrieval: RetrievalOptions | undefined;
      if (fullMemoryTokens({ profile, daySummary: loaded.daySummary, experiences: loaded.experiences, facts: loaded.facts, master: loaded.master }) > cfg.retrievalTokenBudget) {
        const vectors = await loadVectorsCached();
        retrieval = {
          budgetTokens: cfg.retrievalTokenBudget,
          topK: cfg.retrievalTopK,
          queryVector: await embedQuery(input.text, opts.embedder),
          factVectors: vectors.facts,
          experienceVectors: vectors.experiences,
          focusExperienceId: experienceIdForFocus(focus, entryOfBullet, loaded.experiences),
        };
      }
      /** The student's experiences as the turn knows them: the loaded ones, plus any created in this turn. */
      const knownExperiences: Experience[] = [...loaded.experiences];

      const built = buildTutorContext({
        profile,
        daySummary: loaded.daySummary,
        experiences: loaded.experiences,
        facts: loaded.facts,
        master: loaded.master,
        history,
        text: input.text,
        chip: input.chip,
        focus,
        retrieval,
        pendingLink: pendingLinkFrom(history, loaded.facts),
        buildMode,
      });

      /** The factual text for an experience's embedding: its linked, active facts (as this turn sees them). */
      const factTextsFor = (experienceId: string) =>
        [...guard.factsById.values()].filter((f) => f.experience_id === experienceId && f.active).map((f) => f.text);

      /**
       * Auto-link (spec §1.4) for a fact saved without an experience. Embeds the experiences that lack a vector (at most
       * ENSURE_EMBED_LIMIT), then links silently (`fact`) or offers the candidates (`followUp`, an ask_question). Never
       * throws: any failure leaves the fact as it was saved.
       */
      const autolinkSaved = async (fact: Fact, vector: number[]): Promise<{ fact?: Fact; followUp?: TutorActionResult } | null> => {
        if (!deps.loadVectors) return null;
        try {
          const vectors = await loadVectorsCached();
          if (deps.saveExperienceVector) {
            const save = deps.saveExperienceVector.bind(deps);
            await ensureExperienceVectors(
              knownExperiences,
              vectors.experiences,
              (e) => experienceEmbeddingText(e, bulletsForEntry(loaded.master, e.entry_id), factTextsFor(e.id)),
              (t) => embedText(t, opts.embedder),
              save,
            );
          }
          const candidates: ExperienceVector[] = [];
          for (const e of knownExperiences) {
            const vec = vectors.experiences.get(e.id);
            if (vec) candidates.push({ id: e.id, title: e.title, vec });
          }
          const decision = linkDecision(vector, candidates, cfg);
          if (decision.kind === "link") {
            const exp = knownExperiences.find((e) => e.id === decision.experience_id);
            const linked = await deps.linkFact(fact.id, decision.experience_id, exp?.entry_id ?? null);
            guard.factsById.set(linked.id, linked);
            return { fact: linked };
          }
          if (decision.kind === "ask") {
            const followUp = askAboutLink(turnId, fact, decision.candidates);
            return followUp ? { followUp } : null;
          }
          return null;
        } catch (e) {
          console.warn("tutor: auto-link skipped:", e);
          return null;
        }
      };

      const state: TurnState = {
        todayUserTurns: loaded.todayUserTurns,
        recent: [...history.filter((m) => m.created_at.slice(0, 10) === today()), { role: "user", content: input.text }],
      };
      const accepted: TutorActionResult[] = [];
      /** What the message stores, in order: each accepted action and each refused memory write (so a reload shows both). */
      const emitted: TutorStoredAction[] = [];
      const done = deferred<void>();
      // v2.5 §1.5: structural edits apply only when the student's own latest message asks for one (or a chip does).
      const editAsked = asksForEdit(input.text, input.chip);
      // Build mode: the student's answers are the request, so structural edits need no ask (the cap still applies).
      /** Structural edits applied this turn (at most MAX_STRUCTURAL_PER_TURN). */
      let structuralApplied = 0;
      /** Entry and bullet ids this turn has removed from the resume: a later action in the turn may not name them. */
      const turnRemoved = new Set<string>();

      const stream = createUIMessageStream<TutorUIMessage>({
        onError: tutorStreamErrorText,
        execute: async ({ writer }) => {
          try {
            /**
             * A memory write the server refused. The student sees "Couldn't save: <reason>" (persisted with the reply), so a
             * refusal is never silent. Other refusals are not shown: they are retried or dropped by the model.
             */
            const reject = (name: string, reason: string) => {
              if (!isMemoryWrite(name)) return;
              const rejection: RejectedSave = {
                id: `${turnId}:rejected:${emitted.length}`,
                rejected: { name, reason: plainSaveReason(reason) },
              };
              emitted.push(rejection);
              writer.write({ type: "data-rejected", id: rejection.id, data: rejection });
            };

            const run = async (name: ActionName, input: unknown, callId: string): Promise<{ ok: boolean; reason?: string }> => {
              // An example or edit that names no bullet or entry is about what the student has selected (B3).
              const raw = fillTargetFromFocus(name, input, focus, entryOfBullet);
              const refuse = (reason: string, toolReason: string) => {
                console.warn(`tutor: dropped ${name} action: ${reason}`);
                opts.onRejected?.({ raw: { type: name, input: raw }, reason });
                if (isMemoryWrite(name)) {
                  // The model is told plainly, so it does not tell the student it was saved (TUTOR_RULES, Honesty about saves).
                  reject(name, reason);
                  return { ok: false, reason: `NOT saved: ${reason}. Do not tell the student it was saved. ${RETRY_HINT}` };
                }
                return { ok: false, reason: toolReason };
              };
              // v2.5 §1.5: a structural edit needs the student's own request, and at most MAX_STRUCTURAL_PER_TURN a turn.
              if (STRUCTURAL_TYPES.has(name)) {
                const gate = structuralGate({ editAsked, appliedSoFar: structuralApplied, buildMode });
                if (!gate.ok) return refuse(gate.reason, `not applied: ${gate.reason}`);
              }
              const v = fullValidate({ toolName: name, input: raw }, guard);
              if (!v.ok) {
                // The model reads this result, so it can retry the call with a valid id within the step cap.
                const verb = isDisplayOnly(name) ? "not shown" : "not applied";
                return refuse(v.reason, `${verb}: ${v.reason}. ${RETRY_HINT}`);
              }
              const action = v.action;
              if (isStructuralAction(action)) {
                const gone = structuralTargets(action).find((id) => turnRemoved.has(id));
                if (gone) return refuse(`${gone} was removed earlier in this turn`, `not applied: ${gone} was removed earlier in this message. ${RETRY_HINT}`);
              }
              let applied: TutorActionResult["applied"];
              // An auto-link question that follows this action's card (written after it, so the card comes first).
              let followUp: TutorActionResult | undefined;
              try {
                if (action.type === "save_fact") {
                  // The fact's vector is kept from the save's own embedding, for the auto-link below (no second call).
                  const embedded: { vector: number[] | null } = { vector: null };
                  const saved = await persistNewFact(
                    deps,
                    {
                      text: action.text,
                      experience_id: action.experience_id ?? null,
                      message_id: userMsg.id, // the server's id, never the model's
                    },
                    async (t) => {
                      const vector = await embedText(t, opts.embedder);
                      embedded.vector = vector;
                      return vector;
                    },
                  );
                  guard.ownedFactIds.add(saved.fact.id);
                  guard.factsById.set(saved.fact.id, saved.fact);
                  // A duplicate is an update-style no-op: the existing fact is shown, nothing is written twice.
                  applied = saved.duplicate ? { fact: saved.fact, duplicate: true } : { fact: saved.fact };
                  if (!saved.duplicate && !action.experience_id && embedded.vector) {
                    const auto = await autolinkSaved(saved.fact, embedded.vector);
                    if (auto?.fact) applied = { fact: auto.fact };
                    followUp = auto?.followUp;
                  }
                } else if (action.type === "update_fact") {
                  const previous_text = guard.factsById.get(action.fact_id)?.text;
                  const fact = await deps.updateFact(action.fact_id, action.text);
                  guard.factsById.set(fact.id, fact);
                  applied = { fact, previous_text };
                } else if (action.type === "link_fact") {
                  const entryId = knownExperiences.find((e) => e.id === action.experience_id)?.entry_id ?? null;
                  const fact = await deps.linkFact(action.fact_id, action.experience_id, entryId);
                  guard.factsById.set(fact.id, fact);
                  applied = { fact };
                } else if (action.type === "create_experience") {
                  const experience = await deps.createExperience(action);
                  guard.ownedExperienceIds.add(experience.id);
                  knownExperiences.push(experience);
                  applied = { experience };
                } else if (action.type === "propose_edit") {
                  // The cited facts, with the date the edit card shows (B8). Ids were checked by validateAction.
                  // One row per fact: the model may cite the same fact twice.
                  const sources = uniqueSources(action.sources).flatMap((s) => {
                    const f = s.kind === "fact" ? guard.factsById.get(s.fact_id) : undefined;
                    return f ? [{ fact_id: f.id, text: f.text, created_at: f.created_at }] : [];
                  });
                  if (sources.length) applied = { sources };
                } else if (action.type === "set_goal") {
                  await deps.setGoals(action.goals);
                } else if (isStructuralAction(action)) {
                  // Applied on arrival by the client (v2.5 §1.1). Nothing is written here: the note is what the chat shows.
                  applied = { auto: true, note: structuralNote(action, noteNamesFor(loaded.master, knownExperiences)) };
                }
              } catch (e) {
                console.error(`tutor: ${action.type} failed:`, e);
                if (isMemoryWrite(action.type)) {
                  reject(action.type, "could not save");
                  return { ok: false, reason: "NOT saved: could not save. Do not tell the student it was saved." };
                }
                return { ok: false, reason: "could not save" };
              }
              const result: TutorActionResult = { id: `${turnId}:${callId}`, action, applied };
              if (isStructuralAction(action)) {
                structuralApplied++;
                // What is removed from the resume is gone for the rest of this turn, bullets of a removed entry included.
                for (const id of structuralRemovals(action)) {
                  turnRemoved.add(id);
                  for (const b of guard.masterBulletsByEntry.get(id) ?? []) turnRemoved.add(b);
                }
              }
              writer.write({ type: "data-action", id: result.id, data: result });
              accepted.push(result);
              emitted.push(result);
              if (followUp) {
                writer.write({ type: "data-action", id: followUp.id, data: followUp });
                accepted.push(followUp);
                emitted.push(followUp);
              }
              return { ok: true };
            };

            // Each action is a tool. Its execute runs the action on the server (side effects included) and returns
            // only ok/not-ok to the model, so the step loop continues and the model can finish its reply.
            const actionTool = <S extends ZodType>(name: ActionName, schema: S) =>
              tool({
                description: ACTION_DESCRIPTIONS[name],
                inputSchema: schema,
                execute: async (input, { toolCallId }) => run(name, input, toolCallId),
              });
            const tools = {
              save_fact: actionTool("save_fact", ACTION_TOOL_SCHEMAS.save_fact),
              update_fact: actionTool("update_fact", ACTION_TOOL_SCHEMAS.update_fact),
              link_fact: actionTool("link_fact", ACTION_TOOL_SCHEMAS.link_fact),
              create_experience: actionTool("create_experience", ACTION_TOOL_SCHEMAS.create_experience),
              propose_edit: actionTool("propose_edit", ACTION_TOOL_SCHEMAS.propose_edit),
              show_examples: actionTool("show_examples", ACTION_TOOL_SCHEMAS.show_examples),
              ask_question: actionTool("ask_question", ACTION_TOOL_SCHEMAS.ask_question),
              set_goal: actionTool("set_goal", ACTION_TOOL_SCHEMAS.set_goal),
              add_entry: actionTool("add_entry", ACTION_TOOL_SCHEMAS.add_entry),
              replace_entry: actionTool("replace_entry", ACTION_TOOL_SCHEMAS.replace_entry),
              remove_entry: actionTool("remove_entry", ACTION_TOOL_SCHEMAS.remove_entry),
              move_entry: actionTool("move_entry", ACTION_TOOL_SCHEMAS.move_entry),
              add_bullet: actionTool("add_bullet", ACTION_TOOL_SCHEMAS.add_bullet),
              remove_bullet: actionTool("remove_bullet", ACTION_TOOL_SCHEMAS.remove_bullet),
              reorder_bullets: actionTool("reorder_bullets", ACTION_TOOL_SCHEMAS.reorder_bullets),
              edit_entry: actionTool("edit_entry", ACTION_TOOL_SCHEMAS.edit_entry),
            };

            const result = streamText({
              model: withThinkingFallback(model),
              system: built.system,
              messages: [{ role: "user", content: built.prompt }],
              tools,
              // Small thinking budget for chat turns: it cuts time to the first token (onboarding is not affected).
              providerOptions: { google: { thinkingConfig: { thinkingBudget: tutorThinkingBudget() } } },
              // A display-only action that was ACCEPTED ends the turn: its card is the reply, and a further step would
              // repeat the text before it (B11). A rejected one does not stop the turn: the model sees why and may retry.
              // The other stop is the step cap.
              stopWhen: [isStepCount(MAX_STEPS), () => accepted.some((a) => isDisplayOnly(a.action.type))],
              // A call the SDK cannot parse against the action's schema (or a tool that does not exist) never reaches
              // execute. It is reported here as a rejection, and not repaired.
              repairToolCall: async ({ toolCall, error }) => {
                const reason = `schema: ${error.message.split("\n")[0]}`;
                console.warn(`tutor: dropped ${toolCall.toolName} action: ${reason}`);
                opts.onRejected?.({
                  raw: { type: toolCall.toolName, input: toolCall.input },
                  reason,
                });
                reject(toolCall.toolName, reason);
                return null;
              },
            });
            // Only text and boundary chunks come from the model's stream; tool parts never reach the client.
            const modelStreamed = deferred<void>();
            writer.merge(
              toUIMessageStream({ stream: result.stream, onError: tutorStreamErrorText })
                .pipeThrough(onlyClientSafeChunks())
                .pipeThrough(dropRepeatedTextSegments())
                .pipeThrough(onFlushed<ClientChunk>(() => modelStreamed.resolve())),
            );
            // The saved reply is the same text the student saw: each step's text, with repeats dropped (B11).
            const steps = await result.steps;
            let text = savedReplyText(steps.map((s) => s.text));
            meter.add(meterUsage(await result.totalUsage));
            // Honesty (honesty.ts): a reply that says it saved something must follow an accepted memory write or a
            // structural edit this turn. If not, a note is appended to the reply, streamed and stored.
            const wrote = accepted.some((a) => isMemoryWrite(a.action.type) || isStructuralAction(a.action));
            if (!wrote && claimsSave(text)) {
              // The note goes after the model's text, so wait until that text has been streamed.
              await Promise.race([modelStreamed.promise, new Promise<void>((r) => setTimeout(r, 1000))]);
              const noteId = `${turnId}:honesty`;
              writer.write({ type: "text-start", id: noteId });
              writer.write({ type: "text-delta", id: noteId, delta: `\n\n${SAVE_CLAIM_NOTE}` });
              writer.write({ type: "text-end", id: noteId });
              text = `${text}\n\n${SAVE_CLAIM_NOTE}`;
            }
            await deps.saveMessage({ role: "assistant", content: text, actions: emitted });
            state.recent.push({ role: "assistant", content: text });
            finished.resolve({ ...state, previousSummary: loaded.daySummary });
            done.resolve();
          } catch (e) {
            console.error("tutor turn failed:", e);
            writer.write({ type: "error", errorText: tutorStreamErrorText(e) });
            finished.reject(e);
            done.reject(e);
          }
        },
      });
      ready.resolve(createUIMessageStreamResponse({ stream }));
      await done.promise;
    })
    .catch((e) => {
      ready.reject(e);
      finished.reject(e);
    });
  return ready.promise;
}

/** The focus the student sent, kept only when it names a bullet or entry on the current master. */
function resolveFocus(focus: MessageRequest["focus"], master: Resume) {
  if (!focus) return undefined;
  const texts = bulletTextMap(master);
  const entries = new Map(outlineFromDoc(resumeDoc(master)).sections.flatMap((s) => s.items.map((it) => [it.id, it.title] as const)));
  if (focus.bullet_id && texts.has(focus.bullet_id)) {
    return { bullet_id: focus.bullet_id, bulletText: texts.get(focus.bullet_id) };
  }
  if (focus.entry_id && entries.has(focus.entry_id)) {
    return { entry_id: focus.entry_id, entryTitle: entries.get(focus.entry_id) };
  }
  return undefined;
}

/** Tolerant JSON parse for a model's answer, as geminiJSON does: strips code fences and surrounding prose. */
export function parseJsonLoose(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
    throw new Error("The AI returned malformed JSON. Try again.");
  }
}

const OpenerSchema = z.object({
  message: z.string().trim().min(1).max(600),
  options: z.array(z.string().trim().min(1).max(60)).min(2).max(3),
});

const toPriorities = (a: ReturnType<typeof normalizeMasterAnalysis>): TutorPriorities => {
  // Clamped to the PATCH schema's limits (priorities.ts) so the stored lists round-trip through About Me.
  const strengths = clampPriorityList(a.strengths, 5);
  return {
    strengths,
    gaps: clampPriorityList(
      a.gaps.map((g) => g.issue),
      5,
    ),
    weakest_bullet_ids: a.weakest,
    opener_strength: strengths[0],
  };
};

/**
 * First-run onboarding (spec §2, §5B). The silent master review sets the student's priorities (never shown), then the
 * opener is written: one real strength and a "would you like to ...?" question with chips. Idempotent: once the student
 * is onboarded, the existing opener is returned and nothing is called.
 */
export async function runOnboarding(
  deps: TutorDeps,
  model: LanguageModel,
  opts: { waitMs?: number; attempts?: number } = {},
): Promise<{ message: TutorMessage }> {
  const ctx = await deps.loadContext();
  if (ctx.profile.onboarded_at) {
    const existing = await deps.findOpener();
    if (existing) return { message: existing };
  }
  // Build mode (the clean template): nothing to review yet, so the opener is the build's first question.
  const buildMode = isBuildMode(ctx.profile.settings, ctx.master);
  if (!buildMode && isEmptyResume(ctx.master)) {
    throw new TutorInputError("Add your experience to your master resume first, then come back to the tutor.");
  }
  // The claim is a conditional write (onboarded_at is null -> now). Only the winner runs the review; anyone else
  // waits for the winner's opener, so two first-run requests can't both pay for the review.
  const claimed = await deps.claimOnboarding();
  if (!claimed) return { message: await waitForOpener(deps, opts) };

  try {
    return { message: buildMode ? await runBuildOpener(deps) : await runFirstRun(deps, model, ctx) };
  } catch (e) {
    // Let the next attempt run the review again. A failed run must not leave the student marked onboarded.
    await deps.releaseOnboarding().catch((r) => console.warn("tutor: releasing the onboarding claim failed:", r));
    throw e;
  }
}

/** Waits for the claiming request to write the opener. Gives up with TutorBusyError after `attempts` tries. */
async function waitForOpener(deps: TutorDeps, opts: { waitMs?: number; attempts?: number }): Promise<TutorMessage> {
  const waitMs = opts.waitMs ?? 1000;
  const attempts = opts.attempts ?? 8;
  for (let i = 0; i < attempts; i++) {
    const opener = await deps.findOpener();
    if (opener) return opener;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new TutorBusyError("The tutor is still setting up. Try again in a moment.");
}

/** The build-mode opener (no model call). The claim is already held, so a second request waits for this one. */
async function runBuildOpener(deps: TutorDeps): Promise<TutorMessage> {
  await deps.completeOnboarding({ strengths: [], gaps: [], weakest_bullet_ids: [] });
  return deps.saveMessage({
    role: "assistant",
    content: BUILD_OPENER.message,
    actions: [
      {
        id: globalThis.crypto.randomUUID(),
        action: { type: "ask_question", question: BUILD_OPENER.question, chips: [...BUILD_OPENER.chips] },
      },
    ],
  });
}

async function runFirstRun(deps: TutorDeps, model: LanguageModel, ctx: TutorContextData): Promise<TutorMessage> {
  const resume = resumeToPromptText(ctx.master);
  const nonce = newNonce();
  return deps.withBudget("tutor_onboard", async (meter) => {
    const review = await generateText({
      model,
      prompt: masterReviewPrompt({
        resume,
        // The facts About Me shows as rows (visibleFacts): the review reads nothing the student cannot see.
        facts: formatFacts(visibleFacts(ctx.facts, ctx.master).filter((f) => f.active).map((f) => f.text)),
        answers: "",
      }),
    });
    meter.add(meterUsage(review.totalUsage));
    const priorities = toPriorities(normalizeMasterAnalysis(parseJsonLoose(review.text)));
    const opener = await generateText({
      model,
      system: TUTOR_RULES,
      prompt: openerPrompt({ resume, strengths: priorities.strengths, gaps: priorities.gaps, nonce }),
    });
    meter.add(meterUsage(opener.totalUsage));
    const parsed = OpenerSchema.safeParse(parseJsonLoose(opener.text));
    if (!parsed.success) throw new Error("The AI returned an opener in the wrong shape. Try again.");
    await deps.completeOnboarding(priorities);
    return deps.saveMessage({
      role: "assistant",
      content: parsed.data.message,
      actions: [
        {
          id: globalThis.crypto.randomUUID(),
          action: { type: "ask_question", question: "Where should we start?", chips: parsed.data.options },
        },
      ],
    });
  });
}

/** The JSON response for a tutor error: budget (429/503), bad input (400), missing migration (503), or 502. */
export function tutorErrorResponse(e: unknown): NextResponse {
  const budget = budgetErrorResponse(e);
  if (budget) return budget;
  if (e instanceof TutorInputError) return NextResponse.json({ error: e.message }, { status: 400 });
  if (e instanceof TutorBusyError) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof TutorSchemaMissingError) return NextResponse.json({ error: TUTOR_MIGRATION_MESSAGE }, { status: 503 });
  if (isProviderOutOfCredits(e)) {
    console.error("tutor: provider out of credits:", e);
    return NextResponse.json({ error: AI_CREDITS_MESSAGE }, { status: 503 });
  }
  console.error("tutor request failed:", e);
  return NextResponse.json({ error: "The tutor couldn't answer. Try again in a minute." }, { status: 502 });
}
