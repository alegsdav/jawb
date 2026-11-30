"use client";

/**
 * The tutor's chat state for the client (spec §5 C, §9). Wraps `useChat` with the tutor's transport (the server owns
 * the history, so each send carries only the new turn), loads the thread once, opens the first run with the opener,
 * and tracks the fact undo stack. Pure helpers (history mapping, targets, undo entries) are exported for tests.
 */
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { friendlyError, GENERIC_MESSAGE, getApi, postApi, SERVER_DOWN_MESSAGE, SIGNED_OUT_MESSAGE } from "@/lib/api";
import type { ChipId, OnboardResponse, OkResponse, ThreadResponse, TutorUIMessage } from "./api-contract";
import type { TutorAction, TutorActionResult } from "./actions";
import type { TutorMessage } from "./types";

export const MESSAGE_API = "/api/tutor/message";
/** How long a saved or updated fact can be undone from its chip or the undo strip. */
export const UNDO_LINGER_MS = 20_000;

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
export type StoredMessage = Omit<TutorMessage, "actions"> & { actions: (TutorAction | TutorActionResult)[] };

/** True for a stored result (id + action + optional applied), false for a bare action (which has `type`). */
export function isActionResult(a: TutorAction | TutorActionResult): a is TutorActionResult {
  const r = a as Partial<TutorActionResult>;
  return typeof r.id === "string" && typeof r.action === "object" && r.action !== null;
}

/** Maps one stored message to a UI message: its text, then one data-action part per stored action. */
export function toUIMessage(m: StoredMessage): TutorUIMessage {
  const parts: TutorUIMessage["parts"] = [];
  if (m.content) parts.push({ type: "text", text: m.content });
  m.actions.forEach((a, i) => {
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
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Transport

/** Keeps the server's wording for 429 (budget) and other errors; the transport throws it, useChat shows it. */
async function tutorFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.ok) return res;
  let message = res.status === 401 ? SIGNED_OUT_MESSAGE : res.status >= 500 ? SERVER_DOWN_MESSAGE : GENERIC_MESSAGE;
  try {
    const json = (await res.clone().json()) as { error?: unknown };
    if (typeof json.error === "string" && json.error) message = friendlyError(json.error, message);
  } catch {
    /* not JSON: keep the generic wording */
  }
  throw new Error(message);
}

const sortAscending = <T extends { created_at: string }>(messages: T[]) =>
  [...messages].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));

type ThreadLoad = { messages: StoredMessage[]; hasMore: boolean };

/**
 * The thread as the first open shows it: the history, or the opener when the thread is empty (POST onboard, which the
 * server makes idempotent). Errors come back as text for the pane.
 */
async function loadThread(): Promise<{ data: ThreadLoad } | { error: string }> {
  const res = await getApi<ThreadResponse>("/api/tutor/thread?limit=50");
  if (res.error || !res.data) return { error: res.error ?? GENERIC_MESSAGE };
  let history = sortAscending(res.data.messages);
  let more = res.data.has_more;
  if (history.length === 0) {
    const opened = await postApi<OnboardResponse>("/api/tutor/onboard", {});
    if (opened.error || !opened.data) return { error: opened.error ?? GENERIC_MESSAGE };
    history = [opened.data.message];
    more = false;
  }
  return { data: { messages: history, hasMore: more } };
}

// ---------------------------------------------------------------------------------------------------------------
// Hook

export type UseTutorOptions = {
  /** Dev preview: no network. The thread is these messages and sends get a canned reply. */
  offline?: { messages: StoredMessage[] };
};

export function useTutor({ offline }: UseTutorOptions = {}) {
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [oldestAt, setOldestAt] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [undoEntries, setUndoEntries] = useState<UndoEntry[]>([]);
  const [undone, setUndone] = useState<Record<string, true>>({});
  const [undoError, setUndoError] = useState<string | null>(null);
  const seen = useRef(new Set<string>());
  /**
   * The one load of this hook instance. StrictMode runs the load effect twice on mount; the second run must reuse this
   * request rather than fetch the thread (and POST onboard on an empty thread) again. Each run still applies the result
   * only while it is the mounted one.
   */
  const loadRef = useRef<Promise<{ data: ThreadLoad } | { error: string }> | null>(null);

  // Load the thread once per mount (not per tab: the pane stays mounted). An empty thread opens with the opener.
  useEffect(() => {
    if (offline) {
      setMessages(toUIMessages(offline.messages));
      setLoaded(true);
      return;
    }
    let cancelled = false;
    loadRef.current ??= loadThread();
    void loadRef.current.then((res) => {
      if (cancelled) return;
      if ("error" in res) {
        setLoadError(res.error);
        return;
      }
      const { messages: history, hasMore: more } = res.data;
      setMessages(toUIMessages(history));
      setOldestAt(history[0]?.created_at ?? null);
      setHasMore(more);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // Later turns come from the stream; the thread is not reloaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each new fact action joins the undo stack once (live actions carry the saved or previous fact).
  useEffect(() => {
    const fresh: UndoEntry[] = [];
    const now = Date.now();
    for (const m of messages) {
      for (const p of m.parts) {
        if (p.type !== "data-action") continue;
        const result = p.data as TutorActionResult;
        if (seen.current.has(result.id)) continue;
        seen.current.add(result.id);
        const entry = undoEntryFor(result, now);
        if (entry) fresh.push(entry);
      }
    }
    if (fresh.length) setUndoEntries((es) => [...es, ...fresh]);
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
        ...(opts.focus ? { focus: opts.focus } : {}),
      };
      void sendMessage({ text: t }, { body });
    },
    [busy, loaded, offline, sendMessage, setMessages, clearError],
  );

  const loadEarlier = useCallback(async () => {
    if (!oldestAt || loadingEarlier || offline) return;
    setLoadingEarlier(true);
    const res = await getApi<ThreadResponse>(`/api/tutor/thread?limit=50&before=${encodeURIComponent(oldestAt)}`);
    setLoadingEarlier(false);
    if (res.error || !res.data) {
      setLoadError(res.error ?? GENERIC_MESSAGE);
      return;
    }
    const older = sortAscending(res.data.messages);
    if (older.length) {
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

  const error = loadError ?? undoError ?? chatError?.message ?? null;

  return {
    messages,
    status,
    busy,
    loaded,
    error,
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
