"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { WORD_MS } from "@/components/FlowText";
import { isJobOnlyAction, jobActionLine, type ProposeEdit, type TutorActionResult } from "@/lib/tutor/actions";
import type { NudgeLevel } from "@/lib/tutor/config";
import { findProposeEdit, isNudgeParts, nextFewerNudges } from "@/lib/tutor/nudges";
import { loadNudgeLevel, saveNudgeLevel } from "@/lib/tutor/nudgeClient";
import type { TutorUIMessage } from "@/lib/tutor/api-contract";
import { countRevealWords, isRevealed, nextRevealCount, parseTutorText, type RichBlock, type RichSpan } from "@/lib/tutor/richText";
import { hasLaterUserMessage, isLegacyHeadline, legacyHeadlineLine, saveFactChipKind, structuralLine, type StructuralOutcome, type UndoEntry } from "@/lib/tutor/useTutor";
import type { Target } from "@/lib/tutor/targets";
import { LoadingState } from "@/components/ui/loading-state";
import { ActionNote, FactChip } from "./FactChip";
import { EditCard, type FactInfo } from "./EditCard";
import { ExamplesCard } from "./ExamplesCard";
import { QuestionCard } from "./QuestionCard";
import type { DocBridge } from "./contracts";

export type TutorThreadProps = {
  structural?: Record<string, StructuralOutcome>;
  onStructuralUndo?(actionId: string): void;
  messages: TutorUIMessage[];
  loaded: boolean;
  slow?: boolean;
  startedAt?: number;
  busy: boolean;
  status: "submitted" | "streaming" | "ready" | "error";
  bridge: DocBridge;
  selection?: Target | null;
  facts: Map<string, FactInfo>;
  undoEntries: UndoEntry[];
  undone: Record<string, true>;
  onUndo(entry: UndoEntry): void;
  onAsk(text: string): void;
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier(): void;
  lead?: ReactNode;
};

/**
 * The tutor's text as elements: **bold**, line breaks, "- " lists. Never HTML (see richText.ts). With `shown`, only the
 * first `shown` words are drawn, each in the ai-fade look (FlowText's), so the reply reveals word by word; the words
 * are counted in reading order, the same way countRevealWords counts them.
 */
export function RichText({ text, shown }: { text: string; shown?: number }) {
  const counter = { n: 0 };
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

type NudgeView = {
  edit: ProposeEdit | null;
  picked: boolean;
  onPicked(): void;
  apply(edit: ProposeEdit): { ok: true } | { ok: false; error: string };
};

export function TutorThread(props: TutorThreadProps) {
  const { messages, loaded, busy, status, bridge, facts, undoEntries, undone, onUndo, onAsk } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pickedNudges, setPickedNudges] = useState<ReadonlySet<string>>(() => new Set());
  const markPicked = (id: string) => setPickedNudges((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  const nearBottom = useRef(true);
  const last = messages[messages.length - 1];

  const pin = () => {
    const el = scrollRef.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  };
  useEffect(() => {
    pin();
  }, [messages, busy]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => pin());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const streamingId = status === "streaming" ? last?.id : undefined;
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
      {props.lead ? <div className="mb-5">{props.lead}</div> : null}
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
      <span>{structuralLine(result.applied, outcome, isJobOnlyAction(result.action.type))}</span>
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
  nudge: NudgeView | null;
}) {
  const { action, applied } = result;
  if (isLegacyHeadline(result)) {
    const line = legacyHeadlineLine(result);
    return line ? <ActionNote>{line}</ActionNote> : null;
  }
  switch (action.type) {
    case "save_fact":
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
    case "save_skill":
      return <ActionNote>{applied?.duplicate ? `${action.text} is already in About Me → Skills.` : `Saved to About Me → Skills: ${action.text}`}</ActionNote>;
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
      for (const s of applied?.sources ?? []) sourceFacts.set(s.fact_id, { text: s.text, source: s.source, source_label: s.source_label, created_at: s.created_at });
      return <EditCard edit={action} bridge={bridge} facts={sourceFacts} applied={nudge?.picked} onApplied={nudge?.onPicked} />;
    }
    case "swap_bullet":
    case "move_section":
    case "add_skill":
    case "cut":
      return structural || result.applied?.auto ? (
        <StructuralRow result={result} outcome={structural} onUndo={onStructuralUndo} />
      ) : (
        <ActionNote>{jobActionLine(action)}</ActionNote>
      );
    case "show_examples":
      return <ExamplesCard action={action} bridge={bridge} selection={selection} />;
    case "ask_question":
      return (
        <QuestionCard
          action={action}
          actionId={result.id}
          onReply={onAsk}
          disabled={busy}
          answered={answered || nudge?.picked === true}
          nudge={nudge ? { edit: nudge.edit, apply: nudge.apply, onPicked: nudge.onPicked } : undefined}
        />
      );
  }
}
