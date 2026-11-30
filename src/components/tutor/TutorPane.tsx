"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChipId } from "@/lib/tutor/api-contract";
import { chipPrompt, pickChips } from "@/lib/tutor/chips";
import { factsFromMessages, latestActionTarget, useTutor, type Focus, type StoredMessage } from "@/lib/tutor/useTutor";
import { ChipBar } from "./ChipBar";
import { Composer } from "./Composer";
import { TutorThread } from "./TutorThread";
import { UndoStack } from "./UndoStack";
import type { TutorPaneProps, TutorRequest, TutorTab } from "./contracts";

export type TutorOutline = { experienceCount: number; bulletCount: number };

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
export function TutorPane({
  bridge,
  onTab,
  tab,
  aboutMe,
  outline,
  offline,
  request,
}: TutorPaneProps & {
  aboutMe?: ReactNode;
  outline?: TutorOutline;
  offline?: { messages: StoredMessage[] };
  request?: TutorRequest | null;
}) {
  const chat = useTutor({ offline });
  const [showAll, setShowAll] = useState(false);
  const facts = useMemo(() => factsFromMessages(chat.messages), [chat.messages]);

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

  // A requested message goes out once per key, when the thread is loaded and no turn is running (a request that
  // arrives mid-turn waits for it). The key ref also stops StrictMode's second effect run from sending it again.
  const handled = useRef(0);
  const { send: chatSend, loaded, busy } = chat;
  useEffect(() => {
    if (!request || request.key === handled.current || !loaded || busy) return;
    handled.current = request.key;
    chatSend(request.text, { chip: request.chip, focus: request.focus ?? null });
  }, [request, loaded, busy, chatSend]);

  // Chips follow the document's selection as it changes: the bridge is read on every render, and the selection is state.
  const selection = bridge.selection;
  const chips = pickChips({
    selection,
    experienceCount: (outline ?? UNKNOWN_OUTLINE).experienceCount,
    bulletCount: (outline ?? UNKNOWN_OUTLINE).bulletCount,
    pageCount: bridge.pageCount,
    showAll,
  });

  const send = (text: string, chip?: ChipId) => chat.send(text, { chip, focus: selection });

  return (
    <section className="flex h-full min-h-0 flex-col bg-surface [container-type:size]">
      {/* Desktop only: on phones the page's own tab row (resume | tutor | about) drives `tab`. */}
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
              {active ? <span aria-hidden="true" className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="tutor-panel-tutor"
        aria-labelledby="tutor-tab-tutor"
        hidden={tab !== "tutor"}
        className={`min-h-0 flex-1 flex-col ${tab === "tutor" ? "flex" : "hidden"}`}
      >
        <TutorThread
          messages={chat.messages}
          loaded={chat.loaded}
          busy={chat.busy}
          status={chat.status}
          bridge={bridge}
          facts={facts}
          undoEntries={chat.undoEntries}
          undone={chat.undone}
          onUndo={chat.undo}
          onAsk={(text) => send(text)}
          hasMore={chat.hasMore}
          loadingEarlier={chat.loadingEarlier}
          onLoadEarlier={chat.loadEarlier}
        />
        {chat.error ? (
          <p role="alert" className="mx-3 mb-2 rounded-lg bg-bad-bg px-3 py-2 text-xs text-bad">
            {chat.error}
          </p>
        ) : null}
        <div className="shrink-0 pt-1">
          <UndoStack entries={chat.undoEntries} onUndo={chat.undo} />
          <ChipBar
            chips={chips}
            showAll={showAll}
            onToggleAll={() => setShowAll((v) => !v)}
            onPick={(id) => send(chipPrompt(id), id)}
            disabled={chat.busy || !chat.loaded}
          />
          <Composer onSend={(text) => send(text)} disabled={chat.busy || !chat.loaded} />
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
