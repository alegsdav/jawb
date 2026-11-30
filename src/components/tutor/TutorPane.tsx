"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ChipId } from "@/lib/tutor/api-contract";
import { chipRequest, pickChips } from "@/lib/tutor/chips";
import { nextHeldSelection, pickSendFocus, type Target } from "@/lib/tutor/targets";
import {
  factsFromMessages,
  flushWithTimeout,
  latestActionTarget,
  useTutor,
  type Focus,
  type StoredMessage,
  type StructuralOutcome,
} from "@/lib/tutor/useTutor";
import { isStructuralAction, type TutorActionResult } from "@/lib/tutor/actions";
import type { TutorMessage } from "@/lib/tutor/types";
import { firstLine } from "./sheetMath";
import { ChipBar } from "./ChipBar";
import { Composer } from "./Composer";
import { TutorThread } from "./TutorThread";
import { UndoStack } from "./UndoStack";
import type { TutorPaneProps, TutorRequest, TutorTab } from "./contracts";

export type TutorOutline = { experienceCount: number; bulletCount: number };

/** A nudge from the edit re-check. `key` is new for each nudge, so the pane appends each one once. */
export type TutorNudge = { key: number; message: TutorMessage };

/**
 * Used when the counts are not known to the pane: large enough that the resume is not treated as thin.
 * The chip picker only needs "thin or not"; the page can pass the real counts through `outline`.
 */
const UNKNOWN_OUTLINE: TutorOutline = { experienceCount: 99, bulletCount: 99 };

const TABS: { id: TutorTab; label: string }[] = [
  { id: "tutor", label: "Tutor" },
  { id: "about", label: "About Me" },
];

/**
 * The document's selection as the pane acts on it. The document clears its selection when the pointer or focus moves
 * to the tutor (that is what a press on a chip or the composer does), so a chip could vanish before its click, and a
 * send would lose the bullet the student meant. While the student presses or focuses inside the pane, the pane keeps
 * the selection it had just before (`held`). A press or focus outside the pane drops the hold, and the live selection
 * is used again.
 */
export function useHeldSelection(live: Target | null, paneRef: RefObject<HTMLElement | null>): Target | null {
  const liveRef = useRef(live);
  liveRef.current = live;
  const [held, setHeld] = useState<{ sel: Target | null } | null>(null);
  useEffect(() => {
    const onPress = (e: Event) => {
      const inside = paneRef.current?.contains(e.target as Node) ?? false;
      const current = liveRef.current;
      setHeld((prev) => nextHeldSelection(prev, inside, current));
    };
    // Capture phase on the document: runs before the document's own handlers clear the selection.
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("focusin", onPress, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("focusin", onPress, true);
    };
  }, [paneRef]);
  return held ? held.sel : live;
}

/**
 * The right pane on the master page: Tutor | About Me tabs, the conversation, and the composer with its chips and undo
 * strip. `aboutMe` is the About Me tab's body; `offline` runs the thread with no network (the dev preview).
 *
 * One instance, always mounted: `tab` only chooses which body is visible, so switching tabs neither reloads the thread
 * nor remounts About Me. `request` is a message the pane sends on its own (one per new `key`), e.g. from About Me.
 */
export function TutorPane({
  bridge,
  onTab,
  tab,
  aboutMe,
  outline,
  offline,
  request,
  nudge,
  onUnseenChange,
  showTabs = true,
  onLatestLine,
}: TutorPaneProps & {
  aboutMe?: ReactNode;
  outline?: TutorOutline;
  offline?: { messages: StoredMessage[] };
  request?: TutorRequest | null;
  nudge?: TutorNudge | null;
  /** Reports whether a nudge arrived while the Tutor panel was not on screen; the host shows a dot until it is viewed. */
  onUnseenChange?: (unseen: boolean) => void;
  /** False when the host draws the Tutor | About Me tabs itself (the master page puts them in its top bar). */
  showTabs?: boolean;
  /** The first line of the thread's latest message (the phone sheet's peek bar). */
  onLatestLine?: (line: string | null) => void;
}) {
  /**
   * Structural edits the page applied on arrival (v2.5 §1.4), by action id: the chat row shows the outcome and its Undo.
   * The hook calls applyLive once per live auto action (never for history, a reload or a remount).
   */
  const [structural, setStructural] = useState<Record<string, StructuralOutcome>>({});
  const applyLive = (result: TutorActionResult) => {
    if (!isStructuralAction(result.action)) return;
    const out = bridge.applyStructural(result.action, { auto: true });
    const outcome: StructuralOutcome = out.ok ? { ok: true, note: out.note, undo: out.undo } : { ok: false, error: out.error };
    setStructural((prev) => ({ ...prev, [result.id]: outcome }));
  };
  const undoStructural = (actionId: string) => {
    const o = structural[actionId];
    if (!o || !o.ok || !o.undo || o.undone) return;
    o.undo();
    setStructural((prev) => ({ ...prev, [actionId]: { ...o, undone: true } }));
  };
  const chat = useTutor({ offline, onLiveAction: applyLive });
  const lastMessage = chat.messages[chat.messages.length - 1];
  const latestText = lastMessage ? lastMessage.parts.map((p) => (p.type === "text" ? p.text : "")).join("") : "";
  const latestLine = useMemo(() => firstLine(latestText), [latestText]);
  useEffect(() => {
    onLatestLine?.(latestLine);
  }, [latestLine, onLatestLine]);
  const [showAll, setShowAll] = useState(false);
  const paneRef = useRef<HTMLElement>(null);
  const tutorPanelRef = useRef<HTMLDivElement>(null);
  /** Whether the Tutor panel is on screen (false on About Me, and on a phone's Resume tab where the panel is hidden). */
  const [tutorVisible, setTutorVisible] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const facts = useMemo(() => factsFromMessages(chat.messages), [chat.messages]);
  /** What the student has selected, as the pane sends it and picks chips for (see useHeldSelection). */
  const selection = useHeldSelection(bridge.selection ?? null, paneRef);

  // The thread's latest action may point at a bullet or entry: mark it as the one being discussed.
  const target = latestActionTarget(chat.messages);
  const targetKey = target ? JSON.stringify(target) : "";
  const bridgeRef = useRef(bridge);
  useEffect(() => {
    bridgeRef.current = bridge;
  });
  useEffect(() => {
    if (targetKey) bridgeRef.current.focus(JSON.parse(targetKey) as Focus);
  }, [targetKey]);

  /**
   * Every send from this pane: the text, the chip, and `focus` (the explicit one, else the selection). A send that carries
   * a focus also moves the purple "discussing" marker to it at once. Before the send, the page writes any pending autosave
   * (bridge.flushSave, at most 3 s), so the tutor reads the current resume. Sends made while one is still flushing
   * queue behind it in order (nothing typed is dropped); an identical send within a second (a double press) is ignored.
   */
  const sendQueue = useRef<Promise<void>>(Promise.resolve());
  const lastSend = useRef<{ text: string; at: number } | null>(null);
  const submit = (text: string, chip?: ChipId, explicit?: Target | null) => {
    const now = Date.now();
    if (lastSend.current && lastSend.current.text === text && now - lastSend.current.at < 1000) return;
    lastSend.current = { text, at: now };
    const focus = pickSendFocus(explicit, selection);
    if (focus) bridge.focus(focus);
    sendQueue.current = sendQueue.current
      .then(() => flushWithTimeout(bridge.flushSave?.bind(bridge)))
      .then(() => chat.send(text, { chip, focus }))
      .catch(() => {});
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  // A requested message goes out once per key, when the thread is loaded and no turn is running (a request that
  // arrives mid-turn waits for it). The key ref also stops StrictMode's second effect run from sending it again.
  const handled = useRef(0);
  const { loaded, busy } = chat;
  useEffect(() => {
    if (!request || request.key === handled.current || !loaded || busy) return;
    handled.current = request.key;
    submitRef.current(request.text, request.chip, request.focus ?? null);
  }, [request, loaded, busy]);

  // Whether the Tutor panel is on screen: an IntersectionObserver sees a hidden panel as not intersecting.
  useEffect(() => {
    const el = tutorPanelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setTutorVisible(entry?.isIntersecting ?? false));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // A nudge is appended once the thread has loaded (loading would replace it). It sets the dot when the Tutor panel
  // isn't on screen; the dot clears once the panel is.
  const handledNudge = useRef(0);
  const { loaded: threadLoaded, appendMessage } = chat;
  useEffect(() => {
    if (!nudge || nudge.key === handledNudge.current || !threadLoaded) return;
    handledNudge.current = nudge.key;
    appendMessage(nudge.message);
    if (!tutorVisible) setUnseen(true);
  }, [nudge, threadLoaded, appendMessage, tutorVisible]);
  useEffect(() => {
    if (tutorVisible) setUnseen(false);
  }, [tutorVisible]);
  useEffect(() => {
    onUnseenChange?.(unseen);
  }, [unseen, onUnseenChange]);

  // Chips follow the selection as it is held: the bridge is read on every render, and the selection is state.
  const chips = pickChips({
    selection,
    experienceCount: (outline ?? UNKNOWN_OUTLINE).experienceCount,
    bulletCount: (outline ?? UNKNOWN_OUTLINE).bulletCount,
    pageCount: bridge.pageCount,
    showAll,
  });

  return (
    // Fills its column: on phones the page gives the column a definite height, and the thread inside it scrolls.
    <section ref={paneRef} className="flex min-h-0 flex-1 flex-col bg-surface [container-type:size] lg:h-full">
      {/* Desktop only: on phones the page's own tab row (resume | tutor | about) drives `tab`. */}
      {showTabs && (
        <div role="tablist" aria-label="Right pane" className="hidden shrink-0 gap-1 border-b border-border px-2 lg:flex">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tutor-tab-${t.id}`}
                aria-selected={active}
                aria-controls={`tutor-panel-${t.id}`}
                onClick={() => onTab(t.id)}
                className={`relative min-h-11 px-3 text-sm transition-colors ${active ? "font-medium text-fg" : "text-muted hover:text-fg"}`}
              >
                {t.label}
                {t.id === "tutor" && unseen ? (
                  <span role="img" aria-label="New message from the tutor" className="absolute right-1 top-2.5 h-1.5 w-1.5 rounded-full bg-accent" />
                ) : null}
                {active ? <span aria-hidden="true" className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
              </button>
            );
          })}
        </div>
      )}

      <div
        ref={tutorPanelRef}
        role="tabpanel"
        id="tutor-panel-tutor"
        aria-labelledby="tutor-tab-tutor"
        hidden={tab !== "tutor"}
        className={`min-h-0 flex-1 flex-col ${tab === "tutor" ? "flex" : "hidden"}`}
      >
        <TutorThread
          messages={chat.messages}
          // A failed first open shows its retry message, not a loading line that would never end.
          loaded={chat.loaded || chat.loadError !== null}
          slow={chat.slow}
          startedAt={chat.startedAt}
          busy={chat.busy}
          status={chat.status}
          bridge={bridge}
          facts={facts}
          undoEntries={chat.undoEntries}
          undone={chat.undone}
          onUndo={chat.undo}
          structural={structural}
          onStructuralUndo={undoStructural}
          onAsk={(text) => submit(text)}
          hasMore={chat.hasMore}
          loadingEarlier={chat.loadingEarlier}
          onLoadEarlier={chat.loadEarlier}
        />
        {chat.loadError ? (
          // Calm: the first open did not finish, and the student can simply try again.
          <div role="status" className="mx-4 mb-3 flex flex-wrap items-center gap-3 text-sm text-muted">
            <span className="min-w-0 flex-1">{chat.loadError}</span>
            <button type="button" onClick={chat.retry} className="min-h-9 rounded-lg bg-surface-2 px-3 text-sm font-medium text-fg hover:bg-border">
              Try again
            </button>
          </div>
        ) : null}
        {chat.error || chat.earlierError ? (
          <p role="alert" className="mx-3 mb-2 rounded-lg bg-bad-bg px-3 py-2 text-xs text-bad">
            {chat.error ?? chat.earlierError}
          </p>
        ) : null}
        {/* The footer (undo strip, chips, composer) is set off from the thread by one hairline. */}
        <div className="shrink-0 border-t border-border pt-2">
          <UndoStack entries={chat.undoEntries} onUndo={chat.undo} />
          <ChipBar
            chips={chips}
            showAll={showAll}
            onToggleAll={() => setShowAll((v) => !v)}
            onPick={(id) => {
              const r = chipRequest(id, selection);
              submit(r.text, r.chip, r.focus ?? null);
            }}
            disabled={chat.busy || !chat.loaded}
          />
          <Composer onSend={(text) => submit(text)} disabled={chat.busy || !chat.loaded} />
        </div>
      </div>

      <div
        role="tabpanel"
        id="tutor-panel-about"
        aria-labelledby="tutor-tab-about"
        hidden={tab !== "about"}
        className={`min-h-0 flex-1 overflow-y-auto ${tab === "about" ? "" : "hidden"}`}
      >
        {aboutMe ?? <p className="p-4 text-sm text-muted">About Me</p>}
      </div>
    </section>
  );
}
