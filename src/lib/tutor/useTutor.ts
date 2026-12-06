"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_CALLED_EVENT, friendlyError, GENERIC_MESSAGE, getApi, NETWORK_MESSAGE, postApi, SERVER_DOWN_MESSAGE, SIGNED_OUT_MESSAGE } from "@/lib/api";
import { PAGE_COUNT_MAX, type ChipId, type JobOpenerResponse, type OkResponse, type ThreadResponse, type TutorUIMessage } from "./api-contract";
import { isJobOnlyAction, isStructuralAction, type JobOnlyTutorAction, type TutorAction, type TutorActionResult } from "./actions";
import type { DocBridge } from "@/components/tutor/contracts";
import { MEMORY_CHANGED_EVENT } from "./aboutMeTree";
import type { FactInfo } from "./factPill";
import { MEMORY_WRITE, isRejectedSave } from "./honesty";
import { MASTER_SCOPE, type TutorMessage, type TutorScope, type TutorStoredAction } from "./types";

export const MESSAGE_API = "/api/tutor/message";
export const ONBOARD_API = "/api/tutor/onboard";
export const THREAD_API = "/api/tutor/thread?limit=50";
export const UNDO_LINGER_MS = 30_000;
export const OPENER_POLL_MS = 3_000;
export const OPENER_POLL_LIMIT_MS = 120_000;
export const SLOW_OPEN_MS = 5_000;

export type TutorEndpoints = { message: string; thread: string; earlier: (before: string) => string; opener: string };

export function tutorEndpoints(scope: TutorScope): TutorEndpoints {
  if (scope.kind === "master") {
    return {
      message: MESSAGE_API,
      thread: THREAD_API,
      earlier: (before) => `/api/tutor/thread?limit=50&before=${encodeURIComponent(before)}`,
      opener: ONBOARD_API,
    };
  }
  const base = `/api/tutor/job/${encodeURIComponent(scope.job_id)}`;
  return {
    message: `${base}/message`,
    thread: `${base}/thread?limit=50`,
    earlier: (before) => `${base}/thread?limit=50&before=${encodeURIComponent(before)}`,
    opener: `${base}/opener`,
  };
}

export type Focus = { bullet_id?: string; entry_id?: string };
export type SendOptions = { chip?: ChipId; focus?: Focus | null };

export function pagesFor(scope: TutorScope, pageCount?: number): number | undefined {
  return scope.kind === "job" && pageCount !== undefined && Number.isFinite(pageCount) && pageCount >= 1
    ? Math.min(Math.floor(pageCount), PAGE_COUNT_MAX)
    : undefined;
}

export function tutorSendBody(opts: SendOptions, scope: TutorScope, pageCount?: number): Record<string, unknown> {
  const pages = pagesFor(scope, pageCount);
  return {
    ...(opts.chip ? { chip: opts.chip } : {}),
    ...(opts.focus && (opts.focus.bullet_id || opts.focus.entry_id) ? { focus: opts.focus } : {}),
    ...(pages !== undefined ? { pages } : {}),
  };
}

export type UndoEntry = {
  actionId: string;
  factId: string;
  kind: "saved" | "updated";
  text: string;
  previous_text?: string;
  expiresAt: number;
};

export type StoredMessage = Omit<TutorMessage, "actions"> & { actions: (TutorAction | TutorStoredAction)[] };

/**
 * Whether a turn's live arrivals include an accepted memory write (a save, an update, a link, a new experience, a goal).
 * Those were written before their result was sent, so About Me can reload at once.
 */
export function refreshesMemory(arrived: TutorActionResult[]): boolean {
  return arrived.some((r) => MEMORY_WRITE.has(r.action.type));
}

export function isActionResult(a: TutorAction | TutorActionResult): a is TutorActionResult {
  const r = a as Partial<TutorActionResult>;
  return typeof r.id === "string" && typeof r.action === "object" && r.action !== null;
}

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

export function lastUserText(messages: UIMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    return m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
  }
  return "";
}

export function hasLaterUserMessage(messages: { role: string }[], index: number): boolean {
  return messages.slice(index + 1).some((m) => m.role === "user");
}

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

export function latestActionTarget(messages: UIMessage[]): Focus | null {
  let last: TutorActionResult | null = null;
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === "data-action") last = p.data as TutorActionResult;
    }
  }
  return last ? actionTarget(last.action) : null;
}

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

export function actionIds(messages: UIMessage[]): string[] {
  return messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "data-action" ? [(p.data as TutorActionResult).id] : [])));
}

export const FLUSH_TIMEOUT_MS = 3_000;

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

export function autoArrivals(fresh: TutorActionResult[], turnInFlight = true): TutorActionResult[] {
  // Only while this pane has a turn in flight: an auto action that arrives with no turn of this pane's own (another
  // tab's turn, a stream that outlives a remount) is never applied to the resume by itself.
  if (!turnInFlight) return [];
  return fresh.filter((r) => r.applied?.auto === true && (isStructuralAction(r.action) || isJobOnlyAction(r.action.type)));
}

export type StructuralOutcome = { ok: true; note: string; undo?: () => void | boolean; undone?: boolean } | { ok: false; error: string };

export function structuralLine(applied: TutorActionResult["applied"], outcome?: StructuralOutcome, copy = false): string {
  const doc = copy ? "this copy" : "your resume";
  if (outcome && !outcome.ok) return `Couldn't edit ${doc}: ${outcome.error}`;
  const note = (outcome?.ok ? outcome.note : "") || applied?.note || "";
  return note ? `Edited ${doc}: ${note}` : `Edited ${doc}.`;
}

export const isLegacyHeadline = (result: TutorActionResult): boolean => (result.action as { type: string }).type === "set_headline";

export function legacyHeadlineLine(result: TutorActionResult): string | null {
  return isLegacyHeadline(result) && result.applied?.note ? structuralLine(result.applied, undefined, true) : null;
}

export function liveOutcome(action: TutorAction, bridge: Pick<DocBridge, "applyStructural" | "applyJob">): StructuralOutcome | null {
  if (isStructuralAction(action)) {
    const out = bridge.applyStructural(action, { auto: true });
    return out.ok ? { ok: true, note: out.note, undo: out.undo } : { ok: false, error: out.error };
  }
  if (!isJobOnlyAction(action.type) || !bridge.applyJob) return null;
  const out = bridge.applyJob(action as JobOnlyTutorAction, { auto: true });
  return out.ok ? { ok: true, note: out.note, undo: out.undo } : { ok: false, error: out.error };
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

export function factsFromMessages(messages: UIMessage[]): Map<string, FactInfo> {
  const out = new Map<string, FactInfo>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== "data-action") continue;
      const applied = (p.data as TutorActionResult).applied;
      if (applied?.fact) {
        out.set(applied.fact.id, {
          text: applied.fact.text,
          source: applied.fact.source,
          source_label: applied.fact.source_label,
          created_at: applied.fact.created_at,
        });
      }
      for (const s of applied?.sources ?? []) {
        if (!out.has(s.fact_id)) out.set(s.fact_id, { text: s.text, source: s.source, source_label: s.source_label, created_at: s.created_at });
      }
    }
  }
  return out;
}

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
    }
    if (now() + intervalMs > deadline) return null;
    await sleep(intervalMs);
  }
}

async function responseError(res: Response): Promise<string> {
  let message = res.status === 401 ? SIGNED_OUT_MESSAGE : res.status >= 500 ? SERVER_DOWN_MESSAGE : GENERIC_MESSAGE;
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    if (typeof json.error === "string" && json.error) message = friendlyError(json.error, message);
  } catch {
  }
  return message;
}

async function tutorFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.ok) return res;
  throw new Error(await responseError(res));
}

const sortAscending = <T extends { created_at: string }>(messages: T[]) =>
  [...messages].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));

type ThreadLoad = { messages: StoredMessage[]; hasMore: boolean };
type OpenerOutcome = { kind: "message"; message: TutorMessage } | { kind: "busy" } | { kind: "empty" } | { kind: "error"; error: string };

async function requestOpener(endpoints: TutorEndpoints, scope: TutorScope, pages?: number): Promise<OpenerOutcome> {
  let res: Response;
  try {
    res = await fetch(endpoints.opener, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pages !== undefined ? { pages } : {}),
    });
  } catch {
    return scope.kind === "job" ? { kind: "error", error: NETWORK_MESSAGE } : { kind: "busy" };
  } finally {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(API_CALLED_EVENT));
  }
  if (scope.kind === "job") return jobOpenerOutcome(res);
  if (res.status === 409) return { kind: "busy" };
  if (!res.ok) return { kind: "error", error: await responseError(res) };
  const json = (await res.json().catch(() => null)) as { message?: TutorMessage } | null;
  if (!json?.message) return { kind: "error", error: GENERIC_MESSAGE };
  return { kind: "message", message: json.message };
}

async function jobOpenerOutcome(res: Response): Promise<OpenerOutcome> {
  if (!res.ok) {
    if (res.status === 409 || res.status === 400) return { kind: "error", error: await serverErrorText(res) };
    return { kind: "error", error: await responseError(res) };
  }
  const json = (await res.json().catch(() => null)) as JobOpenerResponse | null;
  if (!json) return { kind: "error", error: GENERIC_MESSAGE };
  if (!json.message) return { kind: "empty" };
  return { kind: "message", message: json.message };
}

async function serverErrorText(res: Response): Promise<string> {
  const json = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof json?.error === "string" && json.error ? json.error : GENERIC_MESSAGE;
}

async function readThread(endpoints: TutorEndpoints): Promise<ThreadLoad> {
  const res = await getApi<ThreadResponse>(endpoints.thread);
  if (res.error || !res.data) throw new Error(res.error ?? GENERIC_MESSAGE);
  return { messages: sortAscending(res.data.messages), hasMore: res.data.has_more };
}

export type LoadOutcome = { kind: "ok"; load: ThreadLoad } | { kind: "error"; error: string } | { kind: "stuck" };

export async function loadThread(
  pollOpts: { intervalMs?: number; limitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
  scope: TutorScope = MASTER_SCOPE,
  pageCount?: number | (() => number | undefined),
): Promise<LoadOutcome> {
  const endpoints = tutorEndpoints(scope);
  let history: ThreadLoad;
  try {
    history = await readThread(endpoints);
  } catch (e) {
    return { kind: "error", error: e instanceof Error ? e.message : GENERIC_MESSAGE };
  }
  if (history.messages.length > 0) return { kind: "ok", load: history };
  const opened = await requestOpener(endpoints, scope, pagesFor(scope, typeof pageCount === "function" ? pageCount() : pageCount));
  if (opened.kind === "message") return { kind: "ok", load: { messages: [opened.message], hasMore: false } };
  if (opened.kind === "error") return { kind: "error", error: opened.error };
  if (opened.kind === "empty") {
    try {
      return { kind: "ok", load: await readThread(endpoints) };
    } catch (e) {
      return { kind: "error", error: e instanceof Error ? e.message : GENERIC_MESSAGE };
    }
  }
  const found = await pollForOpener(async () => (await readThread(endpoints)).messages, pollOpts);
  if (!found) return { kind: "stuck" };
  return { kind: "ok", load: { messages: found, hasMore: false } };
}

export type OpenSnapshot = {
  messages: TutorUIMessage[];
  undoEntries: UndoEntry[];
  undone: Record<string, true>;
  oldestAt: string | null;
  hasMore: boolean;
  busy: boolean;
};

export type OpenEntry = {
  promise: Promise<LoadOutcome>;
  startedAt: number;
  result?: LoadOutcome;
  snapshot?: OpenSnapshot;
};

const openEntries = new Map<string, OpenEntry>();

const openEntryKey = (scope: TutorScope): string => (scope.kind === "master" ? "master" : `job:${scope.job_id}`);

export function ensureOpenEntry(
  start?: () => Promise<LoadOutcome>,
  now: () => number = () => Date.now(),
  scope: TutorScope = MASTER_SCOPE,
): OpenEntry {
  const key = openEntryKey(scope);
  const existing = openEntries.get(key);
  if (existing) return existing;
  const entry = { startedAt: now() } as OpenEntry;
  const run = start ?? (() => loadThread({}, scope));
  entry.promise = run().then((result) => {
    entry.result = result;
    return result;
  });
  openEntries.set(key, entry);
  return entry;
}

export function currentOpenEntry(scope: TutorScope = MASTER_SCOPE): OpenEntry | null {
  return openEntries.get(openEntryKey(scope)) ?? null;
}

export function resetOpenEntry(scope?: TutorScope): void {
  if (scope) openEntries.delete(openEntryKey(scope));
  else openEntries.clear();
}

export type UseTutorOptions = {
  offline?: { messages: StoredMessage[] };
  onLiveAction?: (result: TutorActionResult) => void;
  scope?: TutorScope;
  pageCount?: () => number | undefined;
};

export function useTutor({ offline, onLiveAction, scope = MASTER_SCOPE, pageCount }: UseTutorOptions = {}) {
  const onLiveRef = useRef(onLiveAction);
  onLiveRef.current = onLiveAction;
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;
  const scopeId = openEntryKey(scope);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const messageApi = tutorEndpoints(scope).message;
  const transport = useMemo(
    () =>
      new DefaultChatTransport<TutorUIMessage>({
        api: messageApi,
        fetch: tutorFetch,
        // The server owns the history: send only the new turn plus the chip and focus.
        prepareSendMessagesRequest: ({ messages, body }) => ({ body: { text: lastUserText(messages), ...body } }),
      }),
    [messageApi],
  );
  const { messages, setMessages, sendMessage, status, error: chatError, clearError } = useChat<TutorUIMessage>({
    id: scopeId,
    transport,
  });

  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [oldestAt, setOldestAt] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [undoEntries, setUndoEntries] = useState<UndoEntry[]>([]);
  const [undone, setUndone] = useState<Record<string, true>>({});
  const [undoError, setUndoError] = useState<string | null>(null);
  const seen = useRef(new Set<string>());
  const [startedAt, setStartedAt] = useState<number | undefined>(() => currentOpenEntry(scope)?.startedAt);
  const openRef = useRef<OpenEntry | null>(null);

  // The load lives in the module store, so a remount (navigating away and back) reuses it instead of asking again;
  // StrictMode's second run reuses it too.
  useEffect(() => {
    if (offline) {
      setMessages(toUIMessages(offline.messages));
      setLoaded(true);
      return;
    }
    let cancelled = false;
    const entry = ensureOpenEntry(() => loadThread({}, scope, () => pageCountRef.current?.()), undefined, scope);
    openRef.current = entry;
    setStartedAt(entry.startedAt);

    const restore = entry.snapshot;
    if (restore && entry.result?.kind === "ok") {
      for (const id of actionIds(restore.messages)) seen.current.add(id);
      setMessages(restore.messages);
      setUndoEntries(restore.undoEntries);
      setUndone(restore.undone);
      setOldestAt(restore.oldestAt);
      setHasMore(restore.hasMore);
      setLoaded(true);
      if (restore.busy) {
        void readThread(tutorEndpoints(scope))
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, scopeId]);

  useEffect(() => {
    const entry = openRef.current;
    if (!entry || !loaded || offline) return;
    entry.snapshot = { messages, undoEntries, undone, oldestAt, hasMore, busy: status === "submitted" || status === "streaming" };
  }, [messages, undoEntries, undone, oldestAt, hasMore, loaded, status, offline]);

  useEffect(() => {
    if (loaded || loadError || offline) return;
    const since = currentOpenEntry(scopeRef.current)?.startedAt ?? Date.now();
    const t = setTimeout(() => setSlow(true), Math.max(0, SLOW_OPEN_MS - (Date.now() - since)));
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [loaded, loadError, offline, attempt, scopeId]);

  const retry = useCallback(() => {
    resetOpenEntry(scope);
    openRef.current = null;
    setLoadError(null);
    setAttempt((a) => a + 1);
  }, [scope]);

  // Whether this pane has a turn in flight. A live auto structural action is applied to the document only while one is:
  // an action that arrives with no turn of this pane's own (another tab's turn, a stream that outlives a remount) waits
  // for the student to ask again, so nothing changes in the resume on its own.
  const turnInFlight = useRef(false);
  turnInFlight.current = status === "submitted" || status === "streaming";

  useEffect(() => {
    const arrived = takeNewActions(messages, seen.current);
    const now = Date.now();
    const fresh: UndoEntry[] = [];
    for (const result of arrived) {
      const entry = undoEntryFor(result, now);
      if (entry) fresh.push(entry);
    }
    if (fresh.length) setUndoEntries((es) => [...es, ...fresh]);
    if (refreshesMemory(arrived) && typeof window !== "undefined") window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
    for (const result of autoArrivals(arrived, turnInFlight.current)) onLiveRef.current?.(result);
  }, [messages]);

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
      const body = tutorSendBody(opts, scopeRef.current, pageCountRef.current?.());
      void sendMessage({ text: t }, { body });
    },
    [busy, loaded, offline, sendMessage, setMessages, clearError],
  );

  const loadEarlier = useCallback(async () => {
    if (!oldestAt || loadingEarlier || offline) return;
    setLoadingEarlier(true);
    setEarlierError(null);
    const res = await getApi<ThreadResponse>(tutorEndpoints(scope).earlier(oldestAt));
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
  }, [oldestAt, loadingEarlier, offline, setMessages, scope]);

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
    loadError,
    retry,
    slow,
    startedAt,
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
