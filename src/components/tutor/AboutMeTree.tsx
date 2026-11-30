"use client";

import type { KeyboardEvent, ReactNode } from "react";
import type { FactNode, FolderNode, ListKey, TreeNode } from "@/lib/tutor/aboutMeTree";
import { PencilIcon, TrashIcon } from "@/components/icons";

/** What an open edit (or add) row is changing. Built by AboutMe from the node or the add row. */
export type EditTarget =
  | { t: "summary" }
  | { t: "list"; list: ListKey; index: number }
  | { t: "fact"; id: string }
  | { t: "bullet"; id: string; experience_id: string }
  | { t: "experience"; id: string }
  | { t: "add-list"; list: ListKey }
  | { t: "add-fact"; experience_id: string };

/** The one row that is open for typing. `key` is the tree key of the row it replaces (or an add-row key). */
export type Draft = { key: string; target: EditTarget; label: string; value: string };

export type TreeActions = {
  toggle(key: string): void;
  edit(node: TreeNode): void;
  remove(node: TreeNode): void;
  startAdd(key: string, target: EditTarget, label: string): void;
  setDraftValue(value: string): void;
  commit(): void;
  cancel(): void;
  openInTutor(experienceId: string): void;
};

export type TreeCtx = {
  /** Keys of folders the student has closed. Everything else is open. */
  collapsed: ReadonlySet<string>;
  draft: Draft | null;
  actions: TreeActions;
};

/** Summary and experience titles are short; facts, bullets and the summary use a textarea (Shift+Enter for a line break). */
export function isMultiline(t: EditTarget): boolean {
  return t.t === "summary" || t.t === "fact" || t.t === "bullet" || t.t === "add-fact";
}

const ROW = "flex min-h-[34px] w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[14px] hover:bg-surface-2";
const CHILDREN = "ml-[13px] space-y-px border-l border-border pl-[10px]";
const LIST_FOLDERS: ListKey[] = ["goals", "skills", "avoid"];
const ADD_LABEL: Record<ListKey, string> = { goals: "Add goal", skills: "Add skill", avoid: "Add topic to avoid" };

export function AboutMeTree({ nodes, ctx }: { nodes: TreeNode[]; ctx: TreeCtx }) {
  return <ul className="space-y-px">{nodeItems(nodes, ctx)}</ul>;
}

function nodeItems(nodes: TreeNode[], ctx: TreeCtx): ReactNode[] {
  return nodes.map((node) => {
    switch (node.type) {
      case "folder":
        return <FolderItem key={node.key} node={node} ctx={ctx} />;
      case "experience":
        return <ExperienceItem key={node.key} node={node} ctx={ctx} />;
      case "summary":
        return (
          <FileRow
            key={node.key}
            rowKey={node.key}
            ctx={ctx}
            onEdit={() => ctx.actions.edit(node)}
            text={node.text || <span className="text-muted">Add a summary of who you are</span>}
          />
        );
      case "list-item":
        return (
          <FileRow
            key={node.key}
            rowKey={node.key}
            ctx={ctx}
            onEdit={() => ctx.actions.edit(node)}
            onRemove={() => ctx.actions.remove(node)}
            removeLabel={`Remove ${node.text}`}
            text={node.text}
          />
        );
      case "fact":
        return <FactRow key={node.key} node={node} ctx={ctx} />;
      case "bullet":
        return (
          <FileRow
            key={node.key}
            rowKey={node.key}
            ctx={ctx}
            onEdit={() => ctx.actions.edit(node)}
            onRemove={() => ctx.actions.remove(node)}
            removeLabel={`Delete saved bullet: ${node.bullet.text}`}
            text={
              <>
                <span className="text-muted">Saved bullet: </span>
                {node.bullet.text}
              </>
            }
          />
        );
    }
  });
}

function FolderItem({ node, ctx }: { node: FolderNode; ctx: TreeCtx }) {
  const open = !ctx.collapsed.has(node.key);
  const list = LIST_FOLDERS.find((l) => l === node.id);
  const addKey = list ? `add:list:${list}` : null;
  const adding = addKey !== null && ctx.draft?.key === addKey;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => ctx.actions.toggle(node.key)}
        className={`${ROW} font-medium`}
      >
        <Caret open={open} />
        <FolderGlyph />
        <span className="min-w-0 truncate">{node.label}</span>
        <span className="ml-auto shrink-0 pl-2 text-[12px] tabular-nums text-muted">{node.count}</span>
      </button>
      {open && (
        <ul className={`${CHILDREN} mt-px`}>
          {nodeItems(node.children, ctx)}
          {list && addKey && (adding ? (
            <li key={addKey}>
              <DraftForm ctx={ctx} />
            </li>
          ) : (
            <li key={addKey}>
              <AddButton
                label={ADD_LABEL[list]}
                onClick={() => ctx.actions.startAdd(addKey, { t: "add-list", list }, ADD_LABEL[list])}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function ExperienceItem({ node, ctx }: { node: Extract<TreeNode, { type: "experience" }>; ctx: TreeCtx }) {
  const open = !ctx.collapsed.has(node.key);
  const renaming = ctx.draft?.key === node.key;
  const addKey = `add:fact:${node.experience.id}`;
  const { experience } = node;
  return (
    <li>
      {renaming ? (
        <div className="px-1.5 py-1">
          <DraftForm ctx={ctx} />
        </div>
      ) : (
        <div className="flex min-h-[34px] items-start gap-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => ctx.actions.toggle(node.key)}
            className={`${ROW} min-w-0 flex-1 items-start whitespace-normal`}
          >
            <span className="mt-[7px] flex shrink-0 items-center gap-2">
              <Caret open={open} />
              <FolderGlyph />
            </span>
            <span className="min-w-0 flex-1 break-words py-0.5 font-medium">
              {node.label}
              <span className="ml-2 align-middle">
                <OnResumeBadge onResume={node.onResume} />
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => ctx.actions.openInTutor(experience.id)}
            className="shrink-0 rounded-md px-1.5 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-accent"
          >
            Open in tutor
          </button>
          <IconButton label={`Rename ${experience.title}`} onClick={() => ctx.actions.edit(node)}>
            <PencilIcon className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label={`Delete ${experience.title}`} danger onClick={() => ctx.actions.remove(node)}>
            <TrashIcon className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}
      {open && !renaming && (
        <ul className={`${CHILDREN} mt-px`}>
          {nodeItems(node.children, ctx)}
          {ctx.draft?.key === addKey ? (
            <li>
              <DraftForm ctx={ctx} />
            </li>
          ) : (
            <li>
              <AddButton
                label="Add fact"
                onClick={() => ctx.actions.startAdd(addKey, { t: "add-fact", experience_id: experience.id }, `Fact for ${experience.title}`)}
              />
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function FactRow({ node, ctx }: { node: FactNode; ctx: TreeCtx }) {
  return (
    <FileRow
      rowKey={node.key}
      ctx={ctx}
      onEdit={() => ctx.actions.edit(node)}
      onRemove={() => ctx.actions.remove(node)}
      removeLabel={`Delete fact: ${node.fact.text}`}
      text={node.fact.text}
      pill={node.isNew ? <span className="shrink-0 rounded-full bg-accent-soft px-2 py-px text-[11px] font-medium text-accent">New</span> : null}
    />
  );
}

/** A file row: click to edit (the row turns into the draft form), optional remove button. */
function FileRow({
  rowKey, ctx, text, pill = null, onEdit, onRemove, removeLabel,
}: {
  rowKey: string;
  ctx: TreeCtx;
  text: ReactNode;
  pill?: ReactNode;
  onEdit: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  if (ctx.draft?.key === rowKey) {
    return (
      <li className="px-1.5">
        <DraftForm ctx={ctx} />
      </li>
    );
  }
  return (
    <li className="flex min-h-[34px] items-center gap-1">
      <button type="button" onClick={onEdit} className={`${ROW} min-w-0 flex-1 py-1`}>
        <FileGlyph />
        <span className="min-w-0 flex-1 break-words text-[13px] leading-snug">{text}</span>
        {pill}
      </button>
      {onRemove && (
        <IconButton label={removeLabel ?? "Delete"} danger onClick={onRemove}>
          <TrashIcon className="h-3.5 w-3.5" />
        </IconButton>
      )}
    </li>
  );
}

/** The inline editor: Enter (or Save) commits, Shift+Enter adds a line in a textarea, Escape cancels. */
function DraftForm({ ctx }: { ctx: TreeCtx }) {
  const draft = ctx.draft;
  if (!draft) return null;
  const multiline = isMultiline(draft.target);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      ctx.actions.cancel();
    } else if (e.key === "Enter" && !(multiline && e.shiftKey)) {
      e.preventDefault();
      ctx.actions.commit();
    }
  };
  return (
    <div className="space-y-2 py-1.5">
      {multiline ? (
        <textarea
          aria-label={draft.label}
          autoFocus
          rows={3}
          className="input w-full min-h-20 text-[13px]"
          value={draft.value}
          onChange={(e) => ctx.actions.setDraftValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
      ) : (
        <input
          aria-label={draft.label}
          autoFocus
          className="input w-full text-[13px]"
          value={draft.value}
          onChange={(e) => ctx.actions.setDraftValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="inline-flex items-center rounded-md border border-border px-2.5 py-1 text-[13px] font-medium text-fg hover:bg-surface-2"
          onClick={() => ctx.actions.commit()}
        >
          Save
        </button>
        <button
          type="button"
          className="inline-flex items-center rounded-md px-2 py-1 text-[13px] text-muted hover:bg-surface-2 hover:text-fg"
          onClick={() => ctx.actions.cancel()}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[34px] w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] text-muted hover:bg-surface-2 hover:text-fg"
    >
      <span aria-hidden className="w-3 text-center">+</span>
      {label}
    </button>
  );
}

function OnResumeBadge({ onResume }: { onResume: boolean }) {
  return onResume ? (
    <span className="inline-block whitespace-nowrap rounded-full bg-[#ecf8f2] px-2 py-px text-[11px] font-medium text-[#176b47] dark:bg-[#143222] dark:text-[#9fe3c3]">
      On resume
    </span>
  ) : (
    <span className="inline-block whitespace-nowrap rounded-full bg-surface-2 px-2 py-px text-[11px] font-medium text-muted">Not on resume</span>
  );
}

function IconButton({
  label, danger = false, onClick, children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 ${
        danger ? "hover:text-bad" : "hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

function Caret({ open }: { open: boolean }) {
  return (
    <span aria-hidden className="w-3 shrink-0 text-center text-[12px] text-muted">
      {open ? "▾" : "▸"}
    </span>
  );
}

function FolderGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" aria-hidden className="shrink-0 text-accent">
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.4l2 2.2h7.6A1.5 1.5 0 0 1 20 9.7v7.8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
    </svg>
  );
}

function FileGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" aria-hidden className="mt-0.5 shrink-0 text-muted">
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v4h4" />
    </svg>
  );
}
