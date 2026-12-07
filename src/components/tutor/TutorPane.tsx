"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChipId } from "@/lib/tutor/api-contract";
import { chipRequest, chipsFor, type JobPlan } from "@/lib/tutor/chips";
import { focusPillText, pickSendFocus, type Target } from "@/lib/tutor/targets";
import {
  factsFromMessages,
  flushWithTimeout,
  latestActionTarget,
  liveOutcome,
  useTutor,
  type Focus,
  type StoredMessage,
  type StructuralOutcome,
} from "@/lib/tutor/useTutor";
import type { TutorActionResult } from "@/lib/tutor/actions";
import { MASTER_SCOPE, type TutorMessage, type TutorScope } from "@/lib/tutor/types";
import { TabChips } from "@/components/ui/tab-chips";
import { firstLine } from "./sheetMath";
import { ChipBar } from "./ChipBar";
import { Composer } from "./Composer";
import { TutorThread } from "./TutorThread";
import { UndoStack } from "./UndoStack";
import type { TutorPaneProps, TutorRequest, TutorTab } from "./contracts";

export type TutorOutline = { experienceCount: number; bulletCount: number };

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
 * The right pane on the master page: Tutor | About Me tabs, the conversation, and the composer with its chips and undo
 * strip. `aboutMe` is the About Me tab's body; `offline` runs the thread with no network (the dev preview).
 *
 * One instance, always mounted: `tab` only chooses which body is visible, so switching tabs neither reloads the thread
 * nor remounts About Me. `request` is a message the pane sends on its own (one per new `key`), e.g. from About Me.
 */
type TutorPaneAllProps = TutorPaneProps & {
  aboutMe?: ReactNode;
  outline?: TutorOutline;
  offline?: { messages: StoredMessage[] };
  request?: TutorRequest | null;
  nudge?: TutorNudge | null;
  onUnseenChange?: (unseen: boolean) => void;
  showTabs?: boolean;
  onLatestLine?: (line: string | null) => void;
  scope?: TutorScope;
  jobPlan?: JobPlan;
  lead?: ReactNode;
  composerExtra?: ReactNode;
};

export function TutorPane(props: TutorPaneAllProps) {
  const scope = props.scope ?? MASTER_SCOPE;
  const key = scope.kind === "job" ? `job:${scope.job_id}` : "master";
  return <TutorPaneBody key={key} {...props} />;
}

function TutorPaneBody({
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
  scope = MASTER_SCOPE,
  jobPlan,
  lead,
  composerExtra,
}: TutorPaneAllProps) {
  const isJob = scope.kind === "job";
  const activeTab: TutorTab = isJob ? "tutor" : tab;
  const [structural, setStructural] = useState<Record<string, StructuralOutcome>>({});
  const applyLive = (result: TutorActionResult) => {
    const outcome = liveOutcome(result.action, bridge);
    if (!outcome) return;
    setStructural((prev) => ({ ...prev, [result.id]: outcome }));
  };
  const undoStructural = (actionId: string) => {
    const o = structural[actionId];
    if (!o || !o.ok || !o.undo || o.undone) return;
    if (o.undo() === false) return;
    setStructural((prev) => ({ ...prev, [actionId]: { ...o, undone: true } }));
  };
  const chat = useTutor({ offline, onLiveAction: applyLive, scope, pageCount: () => (bridge.pagesMeasured === false ? undefined : bridge.pageCount) });
  const lastMessage = chat.messages[chat.messages.length - 1];
  const latestText = lastMessage ? lastMessage.parts.map((p) => (p.type === "text" ? p.text : "")).join("") : "";
  const latestLine = useMemo(() => firstLine(latestText), [latestText]);
  useEffect(() => {
    onLatestLine?.(latestLine);
  }, [latestLine, onLatestLine]);
  const [showAll, setShowAll] = useState(false);
  const tutorPanelRef = useRef<HTMLDivElement>(null);
  const [tutorVisible, setTutorVisible] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const facts = useMemo(() => factsFromMessages(chat.messages), [chat.messages]);
  const selection = bridge.selection ?? null;

  // tutor's, so it moves the purple box only and never attaches the focus.
  const target = latestActionTarget(chat.messages);
  const targetKey = target ? JSON.stringify(target) : "";
  const bridgeRef = useRef(bridge);
  useEffect(() => {
    bridgeRef.current = bridge;
  });
  useEffect(() => {
    if (targetKey) bridgeRef.current.focus(JSON.parse(targetKey) as Focus, "mark");
  }, [targetKey]);

  const sendQueue = useRef<Promise<void>>(Promise.resolve());
  const lastSend = useRef<{ text: string; at: number } | null>(null);
  const submit = (text: string, chip?: ChipId, explicit?: Target | null) => {
    const now = Date.now();
    if (lastSend.current && lastSend.current.text === text && now - lastSend.current.at < 1000) return;
    lastSend.current = { text, at: now };
    const focus = pickSendFocus(explicit, selection);
    if (focus) bridge.focus(focus, "attach");
    sendQueue.current = sendQueue.current
      .then(() => flushWithTimeout(bridge.flushSave?.bind(bridge)))
      .then(() => chat.send(text, { chip, focus }))
      .catch(() => {});
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const clearFocus = () => bridge.focus(null);

  // arrives mid-turn waits for it). The key ref also stops StrictMode's second effect run from sending it again.
  const handled = useRef(0);
  const { loaded, busy } = chat;
  useEffect(() => {
    if (!request || request.key === handled.current || !loaded || busy) return;
    handled.current = request.key;
    submitRef.current(request.text, request.chip, request.focus ?? null);
  }, [request, loaded, busy]);

  useEffect(() => {
    const el = tutorPanelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setTutorVisible(entry?.isIntersecting ?? false));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // A nudge is appended once the thread has loaded (loading would replace it). It sets the dot when the Tutor panel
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

  const chips = chipsFor(
    scope,
    {
      selection,
      experienceCount: (outline ?? UNKNOWN_OUTLINE).experienceCount,
      bulletCount: (outline ?? UNKNOWN_OUTLINE).bulletCount,
      pageCount: bridge.pageCount,
      showAll,
    },
    jobPlan,
  );

  return (
    // Fills its column: on phones the page gives the column a definite height, and the thread inside it scrolls.
    <section className="flex min-h-0 flex-1 flex-col bg-surface [container-type:size] lg:h-full">
      {showTabs && !isJob && (
        <TabChips
          ariaLabel="Right pane"
          className="hidden shrink-0 gap-1 border-b border-border px-2 lg:flex"
          tabClassName="min-h-11 text-sm"
          activeClassName="font-medium"
          active={tab}
          onSelect={onTab}
          tabs={TABS.map((t) => ({
            key: t.id,
            label: t.label,
            id: `tutor-tab-${t.id}`,
            controls: `tutor-panel-${t.id}`,
            extra: t.id === "tutor" && unseen ? <span role="img" aria-label="New message from the tutor" className="h-1.5 w-1.5 rounded-full bg-accent" /> : null,
          }))}
        />
      )}

      <div
        ref={tutorPanelRef}
        role={isJob ? undefined : "tabpanel"}
        id={isJob ? undefined : "tutor-panel-tutor"}
        aria-labelledby={isJob ? undefined : "tutor-tab-tutor"}
        hidden={activeTab !== "tutor"}
        className={`min-h-0 flex-1 flex-col ${activeTab === "tutor" ? "flex" : "hidden"}`}
      >
        <TutorThread
          messages={chat.messages}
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
          lead={lead}
        />
        {chat.loadError ? (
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
          {selection ? (
            <div className="flex min-w-0 px-3 pb-2">
              <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-3 pr-0.5 text-xs text-fg">
                <span className="min-w-0 truncate">{focusPillText(selection, bridge.targetText?.(selection) ?? null)}</span>
                <button
                  type="button"
                  onClick={clearFocus}
                  aria-label="Stop referring to this bullet"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-border hover:text-fg focus-visible:outline-2 focus-visible:outline-accent max-lg:h-11 max-lg:w-11"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </span>
            </div>
          ) : null}
          <Composer onSend={(text) => submit(text)} disabled={chat.busy || !chat.loaded} onEscape={clearFocus} extra={composerExtra} />
        </div>
      </div>

      {!isJob && (
        <div
          role="tabpanel"
          id="tutor-panel-about"
          aria-labelledby="tutor-tab-about"
          hidden={tab !== "about"}
          className={`quiet-scroll min-h-0 flex-1 overflow-y-auto ${tab === "about" ? "" : "hidden"}`}
        >
          {aboutMe ?? <p className="p-4 text-sm text-muted">About Me</p>}
        </div>
      )}
    </section>
  );
}
