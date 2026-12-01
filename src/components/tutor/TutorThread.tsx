"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { WORD_MS } from "@/components/FlowText";
import type { ProposeEdit, TutorActionResult } from "@/lib/tutor/actions";
import type { NudgeLevel } from "@/lib/tutor/config";
import { findProposeEdit, isNudgeParts, nextFewerNudges } from "@/lib/tutor/nudges";
import { loadNudgeLevel, saveNudgeLevel } from "@/lib/tutor/nudgeClient";
import type { TutorUIMessage } from "@/lib/tutor/api-contract";
import { countRevealWords, isRevealed, nextRevealCount, parseTutorText, type RichBlock, type RichSpan } from "@/lib/tutor/richText";
import { hasLaterUserMessage, saveFactChipKind, structuralLine, type StructuralOutcome, type UndoEntry } from "@/lib/tutor/useTutor";
import type { Target } from "@/lib/tutor/targets";
import { LoadingState } from "@/components/ui/loading-state";
import { ActionNote, FactChip } from "./FactChip";
import { EditCard, type FactInfo } from "./EditCard";
import { ExamplesCard } from "./ExamplesCard";
import { QuestionCard } from "./QuestionCard";
import type { DocBridge } from "./contracts";

export type TutorThreadProps = {
  /** The outcome of each structural edit applied live, by action id (see StructuralOutcome). */
  structural?: Record<string, StructuralOutcome>;
  /** Takes back a structural edit the chat row offers Undo for. */
  onStructuralUndo?(actionId: string): void;
  messages: TutorUIMessage[];
  loaded: boolean;
  /** The first open is taking a while: the loading line reassures. */
  slow?: boolean;
  /** When the first open started (epoch ms): the loading timer counts from here. */
  startedAt?: number;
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

/**
 * The tutor's text as elements: **bold**, line breaks, "- " lists. Never HTML (see richText.ts). With `shown`, only the
 * first `shown` words are drawn, each in the ai-fade look (FlowText's), so the reply reveals word by word; the words
 * are counted in reading order, the same way countRevealWords counts them.
 */
export function RichText({ text, shown }: { text: string; shown?: number }) {
  const counter = { n: 0 };
  /** One span's children: plain (no reveal) or its visible words, with the whitespace between them kept. */
  const words = (s: string, key: string): ReactNode[] =>
    s.split(/(\s+)/).flatMap((part, i): ReactNode[] => {
      if (part === "") return [];
      if (/^\s+$/.test(part)) return [<Fragment key={`${key}-${i}`}>{part}</Fragment>];
      const index = counter.n++;
      if (shown === undefined) return [part];
      return isRevealed(index, shown) ? [<span key={`${key}-${i}`} className="ai-fade inline-block">{part}</span>] : [];
    });
  const spans = (line: RichSpan[], key: string): ReactNode[] =>
    line.flatMap((s, k) => {
      const skey = `${key}-${k}`;
      const children = words(s.text, skey);
      if (children.length === 0) return [];
      if (s.bold) return [<strong key={skey} className="font-semibold">{children}</strong>];
      return [<span key={skey}>{children}</span>];
    });
  const blocks: RichBlock[] = parseTutorText(text);
  return (
    <>
      {blocks.map((block, i) => {
        if (block.kind === "p") {
          const lines = block.lines.map((line, j) => ({ j, nodes: spans(line, `${i}-${j}`) })).filter((l) => l.nodes.length > 0);
          if (lines.length === 0) return null;
          return (
            <p key={i} className="break-words">
              {lines.map(({ j, nodes }) => (
                <span key={j}>
                  {j > 0 ? <br /> : null}
                  {nodes}
                </span>
              ))}
            </p>
          );
        }
        const items = block.items.map((item, j) => ({ j, nodes: spans(item, `${i}-${j}`) })).filter((it) => it.nodes.length > 0);
        if (items.length === 0) return null;
        return (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {items.map(({ j, nodes }) => (
              <li key={j}>{nodes}</li>
            ))}
          </ul>
        );
      })}
    </>
  );
}

/** The reduced-motion preference, read at once on the client and kept in step with the system setting. */
function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduce, setReduce] = useState(() => typeof window !== "undefined" && window.matchMedia?.(query).matches === true);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const update = () => setReduce(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduce;
}

/**
 * A reply's text. A reply that is streaming (or streamed in this session and still catching up) reveals word by word,
 * one word every WORD_MS, faster when far behind (nextRevealCount). The text is hidden from assistive tech until the
 * reveal ends, so a screen reader hears the reply once. Anything else (history, reduced motion) is shown whole.
 */
function ReplyText({ text, live }: { text: string; live: boolean }) {
  const reduce = usePrefersReducedMotion();
  const total = countRevealWords(parseTutorText(text));
  const active = live && !reduce;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!active || shown >= total) return;
    const t = setTimeout(() => setShown((s) => nextRevealCount(s, total)), WORD_MS);
    return () => clearTimeout(t);
  }, [active, shown, total]);
  if (!active) return <RichText text={text} />;
  return (
    <div aria-hidden={shown < total ? true : undefined}>
      <RichText text={text} shown={shown} />
    </div>
  );
}

/** What a nudge message's cards need: its own edit, whether it was already used, and how to apply the edit. */
type NudgeView = {
  edit: ProposeEdit | null;
  /** A chip was used (or the edit applied): the question stops offering its chips. */
  picked: boolean;
  onPicked(): void;
  apply(edit: ProposeEdit): { ok: true } | { ok: false; error: string };
};

/** The conversation: AI replies as plain text, student messages as soft-accent bubbles, cards where actions land. */
export function TutorThread(props: TutorThreadProps) {
  const { messages, loaded, busy, status, bridge, facts, undoEntries, undone, onUndo, onAsk } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Nudge messages whose question was used (by "Apply it" or another chip), by message id. */
  const [pickedNudges, setPickedNudges] = useState<ReadonlySet<string>>(() => new Set());
  const markPicked = (id: string) => setPickedNudges((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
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
  /** Replies that streamed in this session: they keep revealing word by word even after the stream ends. */
  const [liveIds, setLiveIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!streamingId) return;
    setLiveIds((prev) => (prev.has(streamingId) ? prev : new Set(prev).add(streamingId)));
  }, [streamingId]);

  return (
    <div
      ref={scrollRef}
      onScroll={() => {
        const el = scrollRef.current;
        if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      // The thread is the only part that scrolls: on phones the pane fills the height, so this takes what is left.
      className="quiet-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4"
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
          <LoadingState label={props.slow ? "Reading your resume…" : "Opening your tutor"} since={props.startedAt} />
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
          const live = streaming || liveIds.has(message.id);
          // A question's quick replies stop working once the student has written anything after it (B9).
          const answered = hasLaterUserMessage(messages, index);
          const nudge: NudgeView | null = isNudgeParts(message.parts)
            ? {
                edit: findProposeEdit(message.parts),
                picked: pickedNudges.has(message.id),
                onPicked: () => markPicked(message.id),
                apply: (edit) => bridge.applyEdit(edit, { source: "edit" }),
              }
            : null;
          return (
            <li key={message.id} aria-live={live ? "polite" : undefined} aria-busy={streaming || undefined} className="space-y-3 text-sm leading-relaxed text-fg">
              {message.parts.map((part, i) => {
                if (part.type === "text") {
                  return part.text ? (
                    <div key={i} className="space-y-3">
                      <ReplyText text={part.text} live={live} />
                    </div>
                  ) : null;
                }
                if (part.type === "data-rejected") {
                  // A memory write the server refused: the student is told nothing was saved, and why.
                  return <ActionNote key={`${message.id}-${i}`}>Couldn&apos;t save: {part.data.rejected.reason}</ActionNote>;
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
                    structural={props.structural?.[result.id]}
                    onStructuralUndo={props.onStructuralUndo}
                    onAsk={onAsk}
                    busy={busy}
                    answered={answered}
                    nudge={nudge}
                  />
                );
              })}
              {nudge ? <FewerNudges /> : null}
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

/**
 * Under a nudge: "Fewer nudges" steps the level down (on, then low, then off) and says what it is now. Quiet text, so
 * it doesn't compete with the nudge's own Apply.
 */
function FewerNudges() {
  const [status, setStatus] = useState<"idle" | "saving" | "done" | "failed">("idle");
  const [level, setLevel] = useState<NudgeLevel | null>(null);
  const onClick = async () => {
    setStatus("saving");
    const next = nextFewerNudges(await loadNudgeLevel());
    const ok = await saveNudgeLevel(next);
    setLevel(next);
    setStatus(ok ? "done" : "failed");
  };
  if (status === "done" && level === "off") return <p className="text-xs text-muted">Nudges are off. Change them in About Me.</p>;
  // Nudges stay off once they are off: the link is gone.
  return (
    <p className="text-xs text-muted">
      <button
        type="button"
        onClick={onClick}
        disabled={status === "saving"}
        className="min-h-9 rounded px-1 underline-offset-2 hover:text-fg hover:underline disabled:opacity-50"
      >
        {status === "saving" ? "Saving…" : "Fewer nudges"}
      </button>
      {status === "done" ? <span> Nudges are now {level}.</span> : null}
      {status === "failed" ? <span role="alert" className="text-bad"> Couldn&apos;t save that. Try again.</span> : null}
    </p>
  );
}

/**
 * The compact note for a structural edit. Live rows (the page applied it on arrival) offer Undo until it is taken; history
 * rows, which have no outcome, show the note alone.
 */
function StructuralRow({
  result,
  outcome,
  onUndo,
}: {
  result: TutorActionResult;
  outcome?: StructuralOutcome;
  onUndo?(actionId: string): void;
}) {
  const canUndo = outcome?.ok === true && !outcome.undone && typeof outcome.undo === "function" && !!onUndo;
  return (
    <ActionNote>
      <span>{structuralLine(result.applied, outcome)}</span>
      {canUndo ? (
        <>
          {" "}
          <button
            type="button"
            onClick={() => onUndo?.(result.id)}
            className="min-h-9 rounded px-1 font-medium text-fg underline-offset-2 hover:underline"
          >
            Undo
          </button>
        </>
      ) : null}
      {outcome?.ok === true && outcome.undone ? <span> Undone.</span> : null}
    </ActionNote>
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
  structural,
  onStructuralUndo,
  onAsk,
  busy,
  answered,
  nudge,
}: {
  result: TutorActionResult;
  bridge: DocBridge;
  selection: Target | null;
  facts: Map<string, FactInfo>;
  undo: UndoEntry | undefined;
  undone: boolean;
  onUndo(entry: UndoEntry): void;
  structural?: StructuralOutcome;
  onStructuralUndo?(actionId: string): void;
  onAsk(text: string): void;
  busy: boolean;
  answered: boolean;
  /** Set when the message is a nudge: its edit card and question then share the nudge's state. */
  nudge: NudgeView | null;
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
    case "add_entry":
    case "replace_entry":
    case "remove_entry":
    case "move_entry":
    case "add_bullet":
    case "remove_bullet":
    case "reorder_bullets":
    case "edit_entry":
      return <StructuralRow result={result} outcome={structural} onUndo={onStructuralUndo} />;
    case "propose_edit": {
      // The cited facts' text and date come with the action (applied.sources), so the card works after a reload too.
      const sourceFacts = new Map(facts);
      for (const s of applied?.sources ?? []) sourceFacts.set(s.fact_id, { text: s.text, created_at: s.created_at });
      return <EditCard edit={action} bridge={bridge} facts={sourceFacts} applied={nudge?.picked} onApplied={nudge?.onPicked} />;
    }
    case "show_examples":
      return <ExamplesCard action={action} bridge={bridge} selection={selection} />;
    case "ask_question":
      return (
        <QuestionCard
          action={action}
          onReply={onAsk}
          disabled={busy}
          answered={answered || nudge?.picked === true}
          nudge={nudge ? { edit: nudge.edit, apply: nudge.apply, onPicked: nudge.onPicked } : undefined}
        />
      );
  }
}
