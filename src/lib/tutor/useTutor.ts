"use client";

/**
 * The tutor's chat state for the client (spec §5 C, §9). Wraps `useChat` with the tutor's transport (the server owns
 * the history, so each send carries only the new turn), loads the thread once, opens the first run with the opener,
 * and tracks the fact undo stack. Pure helpers (history mapping, targets, undo entries, polling) are exported for tests.
 */
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_CALLED_EVENT, friendlyError, GENERIC_MESSAGE, getApi, postApi, SERVER_DOWN_MESSAGE, SIGNED_OUT_MESSAGE } from "@/lib/api";
import type { ChipId, OkResponse, ThreadResponse, TutorUIMessage } from "./api-contract";
import { isStructuralAction, type TutorAction, type TutorActionResult } from "./actions";
import { MEMORY_CHANGED_EVENT } from "./aboutMeTree";
import { MEMORY_WRITE, isRejectedSave } from "./honesty";
import type { TutorMessage, TutorStoredAction } from "./types";

export const MESSAGE_API = "/api/tutor/message";
export const ONBOARD_API = "/api/tutor/onboard";
export const THREAD_API = "/api/tutor/thread?limit=50";
/** How long a saved or updated fact can be undone from its chip or the undo strip. */
export const UNDO_LINGER_MS = 30_000;
/** While another request writes the opener, the thread is polled this often, for at most this long. */
export const OPENER_POLL_MS = 3_000;
export const OPENER_POLL_LIMIT_MS = 120_000;
/** After this long without an opener, the loading line becomes the reassuring "Reading your resume…". */
export const SLOW_OPEN_MS = 5_000;

export type Focus = { bullet_id?: string; entry_id?: string };
export type SendOptions = { chip?: ChipId; focus?: Focus | null };

/** A fact change the student can take back. Keyed by the action id that created the chip. */
export type UndoEntry = {
  actionId: string;
  factId: string;
  kind: "saved" | "updated";
  /** The text the chip shows (the fact now). */
  text: string;
  /** For "updated": the text the fact had before, restored by undo. */
  previous_text?: string;
  expiresAt: number;
};

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers

/**
 * A stored message as the client gets it. `actions` is either the bare validated actions (older rows, the opener) or
 * the results the server persists (with `applied`, so the fact chips can undo). Both shapes are accepted.
 */
export type StoredMessage = Omit<TutorMessage, "actions"> & { actions: (TutorAction | TutorStoredAction)[] };

/**
 * Whether a turn's live arrivals include an accepted memory write (a save, an update, a link, a new experience, a goal).
 * Those were written before their result was sent, so About Me can reload at once.
 */
export function refreshesMemory(arrived: TutorActionResult[]): boolean {
  return arrived.some((r) => MEMORY_WRITE.has(r.action.type));
}

/** True for a stored result (id + action + optional applied), false for a bare action (which has `type`). */
export function isActionResult(a: TutorAction | TutorActionResult): a is TutorActionResult {
  const r = a as Partial<TutorActionResult>;
  return typeof r.id === "string" && typeof r.action === "object" && r.action !== null;
}

/** Maps one stored message to a UI message: its text, then one part per stored item (an action, or a refused save). */
export function toUIMessage(m: StoredMessage): TutorUIMessage {
  const parts: TutorUIMessage["parts"] = [];
  if (m.content) parts.push({ type: "text", text: m.content });
  m.actions.forEach((a, i) => {
    if (isRejectedSave(a)) {
      parts.push({ type: "data-rejected", id: a.id, data: a });
      return;
    }
    // A bare action gets a deterministic id, so the same history always maps to the same parts.
    const result: TutorActionResult = isActionResult(a) ? a : { id: `${m.id}:${i}`, action: a };
    parts.push({ type: "data-action", id: result.id, data: result });
  });
  return { id: m.id, role: m.role, parts };
}

export function toUIMessages(messages: StoredMessage[]): TutorUIMessage[] {
  return messages.map(toUIMessage);
}

/** The text of the last user message: the only thing the server takes from the request as the turn. */
export function lastUserText(messages: UIMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    return m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  }
  return "";
}

/** True when a user message comes after the message at `index` (so a question there has been answered). */
export function hasLaterUserMessage(messages: { role: string }[], index: number): boolean {
  return messages.slice(index + 1).some((m) => m.role === "user");
}

/** The bullet or entry an action points at (for the purple "discussing" marker), or null. */
export function actionTarget(action: TutorAction): Focus | null {
  switch (action.type) {
    case "propose_edit":
      if (action.bullet_id) return { bullet_id: action.bullet_id };
      if (action.entry_id) return { entry_id: action.entry_id };
      return null;
    case "show_examples":
      if (action.for_bullet_id) return { bullet_id: action.for_bullet_id };
      if (action.for_entry_id) return { entry_id: action.for_entry_id };
      return null;
    default:
      return null;
  }
}

/** The target of the thread's latest action, when it references a bullet or entry. Null otherwise. */
export function latestActionTarget(messages: UIMessage[]): Focus | null {
  let last: TutorActionResult | null = null;
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === "data-action") last = p.data as TutorActionResult;
    }
  }
  return last ? actionTarget(last.action) : null;
}

/** The undo entry a fact action creates, or null when there is nothing to undo (history, or an unchanged fact). */
export function undoEntryFor(result: TutorActionResult, now: number): UndoEntry | null {
  const { action, applied, id } = result;
  // A duplicate wrote nothing: undoing it would delete the older fact the student already had.
  if (action.type === "save_fact" && applied?.fact && !applied.duplicate) {
    return { actionId: id, factId: applied.fact.id, kind: "saved", text: applied.fact.text, expiresAt: now + UNDO_LINGER_MS };
  }
  if (action.type === "update_fact" && applied?.previous_text) {
    return {
      actionId: id,
      factId: action.fact_id,
      kind: "updated",
      text: action.text,
      previous_text: applied.previous_text,
      expiresAt: now + UNDO_LINGER_MS,
    };
  }
  return null;
}

/**
 * The chip a save_fact result shows (FactChip's kind): "known" when the server matched a fact the student already had
 * (nothing was written), otherwise "saved".
 */
export function saveFactChipKind(applied: TutorActionResult["applied"]): "known" | "saved" {
  return applied?.duplicate ? "known" : "saved";
}

/**
 * The undo entries a loaded thread still owes: only the fact changes made in the last UNDO_LINGER_MS, timed from the
 * message that made them. Older history never offers "Don't save" (B6); the server would refuse it anyway.
 */
export function undoEntriesFromHistory(messages: StoredMessage[], now: number): UndoEntry[] {
  const out: UndoEntry[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const at = Date.parse(m.created_at);
    if (!Number.isFinite(at) || now - at >= UNDO_LINGER_MS) continue;
    m.actions.forEach((a, i) => {
      if (isRejectedSave(a)) return;
      const result: TutorActionResult = isActionResult(a) ? a : { id: `${m.id}:${i}`, action: a };
      const entry = undoEntryFor(result, at);
      if (entry && entry.expiresAt > now) out.push(entry);
    });
  }
  return out;
}

/** The action ids in a list of UI messages: the undo stack marks these as already seen (history never re-arms). */
export function actionIds(messages: UIMessage[]): string[] {
  return messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "data-action" ? [(p.data as TutorActionResult).id] : [])));
}

/** How long a send waits for the page to write its pending autosave (bridge.flushSave) before it goes anyway. */
export const FLUSH_TIMEOUT_MS = 3_000;

/**
 * Runs the page's flush before a send, for at most `ms`. Resolves when the flush settles, fails, or the timeout passes,
 * whichever is first. No flush (an older page, the offline preview) resolves at once.
 */
export function flushWithTimeout(flush: (() => Promise<void>) | undefined, ms: number = FLUSH_TIMEOUT_MS): Promise<void> {
  if (!flush) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    Promise.resolve()
      .then(flush)
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

/**
 * The action results in `messages` that `seen` does not have yet, in order. Marks them seen: history is marked seen when
 * it loads, so only actions that arrive live come back here, and each one comes back once (never again on a re-render).
 */
export function takeNewActions(messages: UIMessage[], seen: Set<string>): TutorActionResult[] {
  const fresh: TutorActionResult[] = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "data-action") continue;
      const result = p.data as TutorActionResult;
      if (seen.has(result.id)) continue;
      seen.add(result.id);
      fresh.push(result);
    }
  }
  return fresh;
}

/**
 * Of the live results, the ones the client applies on arrival (v2.5 §1.1): structural actions the server marked
 * `applied.auto`. Everything else stays as it was.
 */
export function autoArrivals(fresh: TutorActionResult[], turnInFlight = true): TutorActionResult[] {
  // Only while this pane has a turn in flight: an auto action that arrives with no turn of this pane's own (another
  // tab's turn, a stream that outlives a remount) is never applied to the resume by itself.
  if (!turnInFlight) return [];
  return fresh.filter((r) => r.applied?.auto === true && isStructuralAction(r.action));
}

/**
 * What the page said when the client applied a structural edit on arrival (v2.5 §1.4). `undo` takes the step back; `undone`
 * is set once it has been taken. Keyed by the action id in the pane; history rows have none.
 */
export type StructuralOutcome = { ok: true; note: string; undo?: () => void; undone?: boolean } | { ok: false; error: string };

/**
 * The chat line for an applied structural edit: "Edited your resume: <note>" (the page's note when it gave one, else the
 * server's), or "Couldn't edit your resume: <error>" when the page refused. Pure.
 */
export function structuralLine(applied: TutorActionResult["applied"], outcome?: StructuralOutcome): string {
  if (outcome && !outcome.ok) return `Couldn't edit your resume: ${outcome.error}`;
  const note = (outcome?.ok ? outcome.note : "") || applied?.note || "";
  return note ? `Edited your resume: ${note}` : "Edited your resume.";
}

/**
 * The undo strip's label (spec §2): "Remembered 1 fact just now", "Updated 2 facts just now", or, when saves and updates
 * are mixed, "3 changes just now". Never "Updated 2 changes".
 */
export function undoLabel(entries: UndoEntry[]): string {
  const n = entries.length;
  if (n === 0) return "";
  const saved = entries.filter((e) => e.kind === "saved").length;
  const facts = n === 1 ? "fact" : "facts";
  if (saved === n) return `Remembered ${n} ${facts} just now`;
  if (saved === 0) return `Updated ${n} ${facts} just now`;
  return `${n} changes just now`;
}

/** The fact text each saved fact id carries, from the actions in the thread (for the source dates on edit cards). */
export function factsFromMessages(messages: UIMessage[]): Map<string, { text: string; source?: string; created_at?: string }> {
  const out = new Map<string, { text: string; source?: string; created_at?: string }>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "data-action") continue;
      const applied = (p.data as TutorActionResult).applied;
      if (applied?.fact) {
        out.set(applied.fact.id, { text: applied.fact.text, source: applied.fact.source, created_at: applied.fact.created_at });
      }
      for (const s of applied?.sources ?? []) {
        if (!out.has(s.fact_id)) out.set(s.fact_id, { text: s.text, created_at: s.created_at });
      }
    }
  }
  return out;
}

/**
 * Polls the thread until it has messages, for a first open whose opener another request is writing. `fetchThread`
 * resolves to the thread's messages (empty while there are none) or rejects on a network error; errors are retried.
 * Resolves to the messages, or null when the limit passes first.
 */
export async function pollForOpener(
  fetchThread: () => Promise<StoredMessage[]>,
  opts: { intervalMs?: number; limitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<StoredMessage[] | null> {
  const intervalMs = opts.intervalMs ?? OPENER_POLL_MS;
  const limitMs = opts.limitMs ?? OPENER_POLL_LIMIT_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = opts.now ?? (() => Date.now());
  const deadline = now() + limitMs;
  for (;;) {
    try {
      const found = await fetchThread();
      if (found.length > 0) return found;
    } catch {
      /* a network blip: try again until the limit */
    }
    if (now() + intervalMs > deadline) return null;
    await sleep(intervalMs);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Transport

/** The wording for a failed response: the server's own message when it has one, else a status-based fallback. */
async function responseError(res: Response): Promise<string> {
  let message = res.status === 401 ? SIGNED_OUT_MESSAGE : res.status >= 500 ? SERVER_DOWN_MESSAGE : GENERIC_MESSAGE;
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    if (typeof json.error === "string" && json.error) message = friendlyError(json.error, message);
  } catch {
    /* not JSON: keep the generic wording */
  }
  return message;
}

/** Keeps the server's wording for 429 (budget) and other errors; the transport throws it, useChat shows it. */
async function tutorFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.ok) return res;
  throw new Error(await responseError(res));
}

const sortAscending = <T extends { created_at: string }>(messages: T[]) =>
  [...messages].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));

type ThreadLoad = { messages: StoredMessage[]; hasMore: boolean };
type OpenerOutcome = { kind: "message"; message: TutorMessage } | { kind: "busy" } | { kind: "error"; error: string };

/**
 * Asks for the opener. 409 (another request is already writing it) and a network error are "busy": the caller waits
 * for the opener to appear rather than failing. Any other failure is an error the student can retry.
 */
async function requestOpener(): Promise<OpenerOutcome> {
  let res: Response;
  try {
    res = await fetch(ONBOARD_API, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  } catch {
    return { kind: "busy" };
  } finally {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(API_CALLED_EVENT));
  }
  if (res.status === 409) return { kind: "busy" };
  if (!res.ok) return { kind: "error", error: await responseError(res) };
  const json = (await res.json().catch(() => null)) as { message?: TutorMessage } | null;
  if (!json?.message) return { kind: "error", error: GENERIC_MESSAGE };
  return { kind: "message", message: json.message };
}

/** Reads the thread (oldest first). Throws on a network or server error, so the poll can retry. */
async function readThread(): Promise<ThreadLoad> {
  const res = await getApi<ThreadResponse>(THREAD_API);
  if (res.error || !res.data) throw new Error(res.error ?? GENERIC_MESSAGE);
  return { messages: sortAscending(res.data.messages), hasMore: res.data.has_more };
}

export type LoadOutcome = { kind: "ok"; load: ThreadLoad } | { kind: "error"; error: string } | { kind: "stuck" };

/**
 * The thread as the first open shows it: the history, or the opener when the thread is empty. When the opener is being
 * written by another request (409), this waits for it (polling) rather than reporting an error; "stuck" means it did not
 * appear within the limit.
 */
export async function loadThread(pollOpts: { intervalMs?: number; limitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<LoadOutcome> {
  let history: ThreadLoad;
  try {
    history = await readThread();
  } catch (e) {
    return { kind: "error", error: e instanceof Error ? e.message : GENERIC_MESSAGE };
  }
  if (history.messages.length > 0) return { kind: "ok", load: history };
  const opened = await requestOpener();
  if (opened.kind === "message") return { kind: "ok", load: { messages: [opened.message], hasMore: false } };
  if (opened.kind === "error") return { kind: "error", error: opened.error };
  const found = await pollForOpener(async () => (await readThread()).messages, pollOpts);
  if (!found) return { kind: "stuck" };
  return { kind: "ok", load: { messages: found, hasMore: false } };
}

// ---------------------------------------------------------------------------------------------------------------
// The first open, kept outside React

/** What the pane showed when it last settled: restored on a remount so the tutor does not reload or reopen. */
export type OpenSnapshot = {
  messages: TutorUIMessage[];
  undoEntries: UndoEntry[];
  undone: Record<string, true>;
  oldestAt: string | null;
  hasMore: boolean;
  /** A turn was still streaming when this was taken; the restore re-reads the thread to pick its reply up. */
  busy: boolean;
};

export type OpenEntry = {
  /** The one load (thread read, or opener). Every mount waits on this promise rather than starting another. */
  promise: Promise<LoadOutcome>;
  /** When the load started (epoch ms): the loading timer counts from here after a remount. */
  startedAt: number;
  /** The load's outcome once it settles. */
  result?: LoadOutcome;
  /** The pane's last state, mirrored while mounted (see useTutor). */
  snapshot?: OpenSnapshot;
};

let openEntry: OpenEntry | null = null;

/**
 * The first open's entry, created by `start` when there is none. One signed-in user per tab, so one entry: a remount
 * gets the entry in flight or settled, and `start` runs once. Pure apart from the module slot, so it is testable.
 */
export function ensureOpenEntry(start: () => Promise<LoadOutcome> = loadThread, now: () => number = () => Date.now()): OpenEntry {
  if (openEntry) return openEntry;
  const entry = { startedAt: now() } as OpenEntry;
  entry.promise = start().then((result) => {
    entry.result = result;
    return result;
  });
  openEntry = entry;
  return entry;
}

/** The current entry, or null before the first open starts (or after a reset). */
export function currentOpenEntry(): OpenEntry | null {
  return openEntry;
}

/**
 * Forgets the first open: the next mount loads again. Used by retry, and should be called when the signed-in user
 * changes (sign-out), since the entry is per tab.
 */
export function resetOpenEntry(): void {
  openEntry = null;
}

// ---------------------------------------------------------------------------------------------------------------
// Hook

export type UseTutorOptions = {
  /** Dev preview: no network. The thread is these messages and sends get a canned reply. */
  offline?: { messages: StoredMessage[] };
  /**
   * Called once for each action that arrives live (never for history, a reload or a remount), with the result as the
   * server sent it. The pane applies the auto structural ones here (see autoArrivals).
   */
  onLiveAction?: (result: TutorActionResult) => void;
};

export function useTutor({ offline, onLiveAction }: UseTutorOptions = {}) {
  /** The latest callback, read by the effect below without re-running it. */
  const onLiveRef = useRef(onLiveAction);
  onLiveRef.current = onLiveAction;
  const [transport] = useState(
    () =>
      new DefaultChatTransport<TutorUIMessage>({
        api: MESSAGE_API,
        fetch: tutorFetch,
        // The server owns the history: send only the new turn plus the chip and focus.
        prepareSendMessagesRequest: ({ messages, body }) => ({ body: { text: lastUserText(messages), ...body } }),
      }),
  );
  const { messages, setMessages, sendMessage, status, error: chatError, clearError } = useChat<TutorUIMessage>({ transport });

  const [loaded, setLoaded] = useState(false);
  /** The first open failed in a way the student can retry (after the opener poll gave up, or a server error). */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The first open is taking a while: the loading line says so. */
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [oldestAt, setOldestAt] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [undoEntries, setUndoEntries] = useState<UndoEntry[]>([]);
  const [undone, setUndone] = useState<Record<string, true>>({});
  const [undoError, setUndoError] = useState<string | null>(null);
  /** Action ids already seen. History is marked seen when it loads, so only live actions join the undo stack. */
  const seen = useRef(new Set<string>());
  /** When the first open started: the loading line counts from here, so a remount keeps the original count. */
  const [startedAt, setStartedAt] = useState<number | undefined>(() => currentOpenEntry()?.startedAt);
  /** The open entry this mount loaded from: the pane's state is mirrored into it (see the snapshot effect). */
  const openRef = useRef<OpenEntry | null>(null);

  // Load the thread once per attempt (not per tab: the pane stays mounted). An empty thread opens with the opener.
  // The load lives in the module store, so a remount (navigating away and back) reuses it instead of asking again;
  // StrictMode's second run reuses it too.
  useEffect(() => {
    if (offline) {
      setMessages(toUIMessages(offline.messages));
      setLoaded(true);
      return;
    }
    let cancelled = false;
    const entry = ensureOpenEntry();
    openRef.current = entry;
    setStartedAt(entry.startedAt);

    const restore = entry.snapshot;
    if (restore && entry.result?.kind === "ok") {
      // A remount after the first open settled: show what the pane had, at once.
      for (const id of actionIds(restore.messages)) seen.current.add(id);
      setMessages(restore.messages);
      setUndoEntries(restore.undoEntries);
      setUndone(restore.undone);
      setOldestAt(restore.oldestAt);
      setHasMore(restore.hasMore);
      setLoaded(true);
      // The pane was unmounted mid-reply: the reply is on the server, so read the thread again for it.
      if (restore.busy) {
        void readThread()
          .then(({ messages: fresh }) => {
            if (cancelled) return;
            for (const id of actionIds(toUIMessages(fresh))) seen.current.add(id);
            setMessages(toUIMessages(fresh));
          })
          .catch(() => {});
      }
      return () => {
        cancelled = true;
      };
    }

    void entry.promise.then((res) => {
      if (cancelled) return;
      if (res.kind !== "ok") {
        setLoadError(res.kind === "stuck" ? "The tutor is taking longer than usual to open." : res.error);
        return;
      }
      const { messages: history, hasMore: more } = res.load;
      for (const id of actionIds(toUIMessages(history))) seen.current.add(id);
      setUndoEntries(undoEntriesFromHistory(history, Date.now()));
      setMessages(toUIMessages(history));
      setOldestAt(history[0]?.created_at ?? null);
      setHasMore(more);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // Later turns come from the stream; the thread is reloaded only by retry().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Mirror the pane's state into the open entry while it is loaded, so a remount can restore it.
  useEffect(() => {
    const entry = openRef.current;
    if (!entry || !loaded || offline) return;
    entry.snapshot = { messages, undoEntries, undone, oldestAt, hasMore, busy: status === "submitted" || status === "streaming" };
  }, [messages, undoEntries, undone, oldestAt, hasMore, loaded, status, offline]);

  // The loading line turns reassuring when the first open is slow (counted from the original start).
  useEffect(() => {
    if (loaded || loadError || offline) return;
    const since = currentOpenEntry()?.startedAt ?? Date.now();
    const t = setTimeout(() => setSlow(true), Math.max(0, SLOW_OPEN_MS - (Date.now() - since)));
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [loaded, loadError, offline, attempt]);

  /** Tries the first open again (after a stuck or failed one). */
  const retry = useCallback(() => {
    resetOpenEntry();
    openRef.current = null;
    setLoadError(null);
    setAttempt((a) => a + 1);
  }, []);

  // Whether this pane has a turn in flight. A live auto structural action is applied to the document only while one is:
  // an action that arrives with no turn of this pane's own (another tab's turn, a stream that outlives a remount) waits
  // for the student to ask again, so nothing changes in the resume on its own.
  const turnInFlight = useRef(false);
  turnInFlight.current = status === "submitted" || status === "streaming";

  // Each new fact action joins the undo stack once (live actions carry the saved or previous fact, arriving now). Each
  // live auto structural action is handed to the page once, here (history was marked seen when it loaded).
  useEffect(() => {
    const arrived = takeNewActions(messages, seen.current);
    const now = Date.now();
    const fresh: UndoEntry[] = [];
    for (const result of arrived) {
      const entry = undoEntryFor(result, now);
      if (entry) fresh.push(entry);
    }
    if (fresh.length) setUndoEntries((es) => [...es, ...fresh]);
    // The tutor saved something: an open About Me reloads, so what it remembers shows at once.
    if (refreshesMemory(arrived) && typeof window !== "undefined") window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
    for (const result of autoArrivals(arrived, turnInFlight.current)) onLiveRef.current?.(result);
  }, [messages]);

  // Drop undo entries when their linger ends.
  useEffect(() => {
    if (undoEntries.length === 0) return;
    const soonest = Math.min(...undoEntries.map((e) => e.expiresAt));
    const t = setTimeout(() => setUndoEntries((es) => es.filter((e) => e.expiresAt > Date.now())), Math.max(0, soonest - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [undoEntries]);

  const busy = status === "submitted" || status === "streaming";

  const send = useCallback(
    (text: string, opts: SendOptions = {}) => {
      const t = text.trim();
      if (!t || t.length > 2000 || busy || !loaded) return;
      if (offline) {
        const id = `offline-${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          { id: `${id}-u`, role: "user", parts: [{ type: "text", text: t }] },
          {
            id: `${id}-a`,
            role: "assistant",
            parts: [{ type: "text", text: "Offline preview: nothing was sent. The live tutor replies here." }],
          },
        ]);
        return;
      }
      clearError();
      const body = {
        ...(opts.chip ? { chip: opts.chip } : {}),
        ...(opts.focus && (opts.focus.bullet_id || opts.focus.entry_id) ? { focus: opts.focus } : {}),
      };
      void sendMessage({ text: t }, { body });
    },
    [busy, loaded, offline, sendMessage, setMessages, clearError],
  );

  const loadEarlier = useCallback(async () => {
    if (!oldestAt || loadingEarlier || offline) return;
    setLoadingEarlier(true);
    setEarlierError(null);
    const res = await getApi<ThreadResponse>(`/api/tutor/thread?limit=50&before=${encodeURIComponent(oldestAt)}`);
    setLoadingEarlier(false);
    if (res.error || !res.data) {
      setEarlierError(res.error ?? GENERIC_MESSAGE);
      return;
    }
    const older = sortAscending(res.data.messages);
    if (older.length) {
      for (const id of actionIds(toUIMessages(older))) seen.current.add(id);
      setMessages((prev) => [...toUIMessages(older), ...prev]);
      setOldestAt(older[0].created_at);
    }
    setHasMore(res.data.has_more);
  }, [oldestAt, loadingEarlier, offline, setMessages]);

  /** Take a fact change back: deletes a saved fact, or restores the text it had. */
  const undo = useCallback(
    async (entry: UndoEntry) => {
      setUndoError(null);
      if (offline) {
        setUndone((u) => ({ ...u, [entry.actionId]: true }));
        setUndoEntries((es) => es.filter((e) => e.actionId !== entry.actionId));
        return;
      }
      const body = entry.kind === "updated" ? { previous_text: entry.previous_text } : {};
      const res = await postApi<OkResponse>(`/api/tutor/facts/${encodeURIComponent(entry.factId)}/undo`, body);
      if (res.error) {
        setUndoError(res.error);
        return;
      }
      setUndone((u) => ({ ...u, [entry.actionId]: true }));
      setUndoEntries((es) => es.filter((e) => e.actionId !== entry.actionId));
    },
    [offline],
  );

  /** Appends a message the server sent outside the chat (a nudge from the edit re-check). No refetch; a repeat id is ignored. */
  const appendMessage = useCallback(
    (m: TutorMessage) => {
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, toUIMessage(m)]));
    },
    [setMessages],
  );

  return {
    messages,
    status,
    busy,
    loaded,
    appendMessage,
    /** A first open that can be retried (see retry). */
    loadError,
    retry,
    /** The first open is taking a while. */
    slow,
    /** When the first open started (epoch ms), for the loading timer. */
    startedAt,
    /** Send and undo errors: shown in red. */
    error: undoError ?? chatError?.message ?? null,
    earlierError,
    hasMore,
    loadingEarlier,
    loadEarlier,
    send,
    undoEntries,
    undone,
    undo,
    clearError,
  };
}
