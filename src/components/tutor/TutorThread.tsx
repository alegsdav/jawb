"use client";

import { useEffect, useRef } from "react";
import type { TutorActionResult } from "@/lib/tutor/actions";
import type { TutorUIMessage } from "@/lib/tutor/api-contract";
import { parseTutorText, type RichSpan } from "@/lib/tutor/richText";
import { hasLaterUserMessage, saveFactChipKind, type UndoEntry } from "@/lib/tutor/useTutor";
import type { Target } from "@/lib/tutor/targets";
import { LoadingState } from "@/components/ui/loading-state";
import { ActionNote, FactChip } from "./FactChip";
import { EditCard, type FactInfo } from "./EditCard";
import { ExamplesCard } from "./ExamplesCard";
import { QuestionCard } from "./QuestionCard";
import type { DocBridge } from "./contracts";

export type TutorThreadProps = {
  messages: TutorUIMessage[];
  loaded: boolean;
  /** The first open is taking a while: the loading line reassures. */
  slow?: boolean;
  busy: boolean;
  status: "submitted" | "streaming" | "ready" | "error";
  bridge: DocBridge;
  /** What the pane is acting on (the held selection); examples apply to it when they name no target. */
  selection?: Target | null;
  facts: Map<string, FactInfo>;
  undoEntries: UndoEntry[];
  undone: Record<string, true>;
  onUndo(entry: UndoEntry): void;
  onAsk(text: string): void;
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier(): void;
};

/** The tutor's text as elements: **bold**, line breaks, "- " lists. Never HTML (see richText.ts). */
export function RichText({ text }: { text: string }) {
  const spans = (line: RichSpan[], key: string) =>
    line.map((s, k) => (s.bold ? <strong key={`${key}-${k}`} className="font-semibold">{s.text}</strong> : <span key={`${key}-${k}`}>{s.text}</span>));
  return (
    <>
      {parseTutorText(text).map((block, i) =>
        block.kind === "p" ? (
          <p key={i} className="break-words">
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 ? <br /> : null}
                {spans(line, `${i}-${j}`)}
              </span>
            ))}
          </p>
        ) : (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {block.items.map((item, j) => (
              <li key={j}>{spans(item, `${i}-${j}`)}</li>
            ))}
          </ul>
        ),
      )}
    </>
  );
}

/** The conversation: AI replies as plain text, student messages as soft-accent bubbles, cards where actions land. */
export function TutorThread(props: TutorThreadProps) {
  const { messages, loaded, busy, status, bridge, facts, undoEntries, undone, onUndo, onAsk } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Still at the bottom (within a line or two): new content and a growing footer keep the newest text in view. */
  const nearBottom = useRef(true);
  const last = messages[messages.length - 1];

  const pin = () => {
    const el = scrollRef.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  };
  // Follow the stream, but only while the student has not scrolled up to read.
  useEffect(() => {
    pin();
  }, [messages, busy]);
  // The footer (undo strip, chips, composer) changes this region's height; re-pin when that happens.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => pin());
    observer.observe(el);
    return () => observer.disconnect();
    // pin reads refs only, so the observer is set up once.
  }, []);

  const streamingId = status === "streaming" ? last?.id : undefined;

  return (
    <div
      ref={scrollRef}
      onScroll={() => {
        const el = scrollRef.current;
        if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      // The thread is the only part that scrolls: on phones the pane fills the height, so this takes what is left.
      className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
    >
      {props.hasMore ? (
        <div className="mb-4 flex justify-center">
          <button
            type="button"
            onClick={props.onLoadEarlier}
            disabled={props.loadingEarlier}
            className="min-h-9 rounded-full px-3 text-xs text-muted hover:text-fg disabled:opacity-50"
          >
            {props.loadingEarlier ? "Loading earlier messages…" : "Load earlier messages"}
          </button>
        </div>
      ) : null}

      {!loaded ? (
        <div className="text-sm text-muted">
          <LoadingState label={props.slow ? "Reading your resume…" : "Opening your tutor"} />
        </div>
      ) : null}

      <ol className="space-y-5">
        {messages.map((message, index) => {
          if (message.role === "user") {
            const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
            return (
              <li key={message.id} className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-sm text-fg">
                  {text}
                </p>
              </li>
            );
          }
          const streaming = message.id === streamingId;
          // A question's quick replies stop working once the student has written anything after it (B9).
          const answered = hasLaterUserMessage(messages, index);
          return (
            <li key={message.id} aria-live={streaming ? "polite" : undefined} aria-busy={streaming || undefined} className="space-y-3 text-sm leading-relaxed text-fg">
              {message.parts.map((part, i) => {
                if (part.type === "text") {
                  return part.text ? (
                    <div key={i} className="space-y-3">
                      <RichText text={part.text} />
                    </div>
                  ) : null;
                }
                if (part.type !== "data-action") return null;
                const result = part.data;
                return (
                  <ActionView
                    key={`${message.id}-${i}`}
                    result={result}
                    bridge={bridge}
                    selection={props.selection ?? null}
                    facts={facts}
                    undo={undoEntries.find((e) => e.actionId === result.id)}
                    undone={!!undone[result.id]}
                    onUndo={onUndo}
                    onAsk={onAsk}
                    busy={busy}
                    answered={answered}
                  />
                );
              })}
            </li>
          );
        })}
      </ol>

      {status === "submitted" ? (
        <div className="mt-4 text-sm text-muted">
          <LoadingState label="Thinking" />
        </div>
      ) : null}
    </div>
  );
}

function ActionView({
  result,
  bridge,
  selection,
  facts,
  undo,
  undone,
  onUndo,
  onAsk,
  busy,
  answered,
}: {
  result: TutorActionResult;
  bridge: DocBridge;
  selection: Target | null;
  facts: Map<string, FactInfo>;
  undo: UndoEntry | undefined;
  undone: boolean;
  onUndo(entry: UndoEntry): void;
  onAsk(text: string): void;
  busy: boolean;
  answered: boolean;
}) {
  const { action, applied } = result;
  switch (action.type) {
    case "save_fact":
      // A duplicate wrote nothing and has nothing to undo: say the student already had it (B10).
      if (saveFactChipKind(applied) === "known") {
        return <FactChip kind="known" text={applied?.fact?.text ?? action.text} undoable={false} undone={false} onUndo={() => {}} />;
      }
      return (
        <FactChip
          kind="saved"
          text={applied?.fact?.text ?? action.text}
          undoable={!!undo}
          undone={undone}
          onUndo={() => undo && onUndo(undo)}
        />
      );
    case "update_fact":
      return (
        <FactChip
          kind="updated"
          text={action.text}
          previous={applied?.previous_text}
          undoable={!!undo}
          undone={undone}
          onUndo={() => undo && onUndo(undo)}
        />
      );
    case "create_experience":
      return <ActionNote>Added {action.title} to About Me, not on the resume.</ActionNote>;
    case "set_goal":
      return action.goals.length > 0 ? <ActionNote>Goal saved: {action.goals.join("; ")}</ActionNote> : null;
    case "link_fact":
      return null;
    case "propose_edit": {
      // The cited facts' text and date come with the action (applied.sources), so the card works after a reload too.
      const sourceFacts = new Map(facts);
      for (const s of applied?.sources ?? []) sourceFacts.set(s.fact_id, { text: s.text, created_at: s.created_at });
      return <EditCard edit={action} bridge={bridge} facts={sourceFacts} />;
    }
    case "show_examples":
      return <ExamplesCard action={action} bridge={bridge} selection={selection} />;
    case "ask_question":
      return <QuestionCard action={action} onReply={onAsk} disabled={busy} answered={answered} />;
  }
}
