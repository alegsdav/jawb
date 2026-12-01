"use client";

import { useId, type KeyboardEvent, type ReactNode } from "react";
import type { ExperienceNode, FactNode, FolderNode, ListKey, ResumeLineNode, TreeNode } from "@/lib/tutor/aboutMeTree";
import { hasNewFact } from "@/lib/tutor/aboutMeTree";
import { PencilIcon, TrashIcon } from "@/components/icons";

/** What an open edit (or add) row is changing. Built by AboutMe from the node or the add row. */
export type EditTarget =
  | { t: "summary" }
  /** Today's chat note (tutor_profile.day_summary). */
  | { t: "day-note" }
  | { t: "list"; list: ListKey; index: number }
  | { t: "fact"; id: string }
  | { t: "bullet"; id: string; experience_id: string }
  | { t: "experience"; id: string }
  /** A line of the resume: edited in the document (bridge.setLineText). `multiline` for a bullet. */
  | { t: "line"; lineId: string; multiline: boolean }
  | { t: "add-list"; list: ListKey }
  | { t: "add-fact"; experience_id: string };

/** The one row that is open for typing. `key` is the tree key of the row it replaces (or an add-row key). */
export type Draft = { key: string; target: EditTarget; label: string; value: string };

export type TreeActions = {
  /** Flips a folder. `defaultOpen` is what the folder shows before the student has touched it. */
  toggle(key: string, defaultOpen: boolean): void;
  edit(node: TreeNode): void;
  remove(node: TreeNode): void;
  startAdd(key: string, target: EditTarget, label: string): void;
  setDraftValue(value: string): void;
  commit(): void;
  cancel(): void;
  openInTutor(experienceId: string): void;
  /** The membership dot: moves an experience or a bullet onto or off the resume. */
  toggleMembership(node: TreeNode): void;
};

export type TreeCtx = {
  /** Folder states the student has set by clicking. Folders not in here show their default. */
  overrides: ReadonlyMap<string, boolean>;
  draft: Draft | null;
  actions: TreeActions;
  /** True when the page is connected, so a membership dot is a button. Without it the dot only shows the state. */
  membership: boolean;
};

/** Summary and experience titles are short; facts, bullets and the summary use a textarea (Shift+Enter for a line break). */
export function isMultiline(t: EditTarget): boolean {
  if (t.t === "line") return t.multiline;
  return t.t === "summary" || t.t === "day-note" || t.t === "fact" || t.t === "bullet" || t.t === "add-fact";
}

const ROW = "flex min-h-[34px] w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[14px] hover:bg-surface-2";
const CHILDREN = "ml-[13px] space-y-px border-l border-border pl-[10px]";
/** Row actions: hidden until the row is hovered or has keyboard focus (opacity, so they stay reachable). */
const REVEAL = "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100";
const LIST_FOLDERS: ListKey[] = ["goals", "skills", "avoid", "strengths", "gaps"];
const ADD_LABEL: Record<ListKey, string> = {
  goals: "Add goal",
  skills: "Add skill",
  avoid: "Add topic to avoid",
  strengths: "Add strength",
  gaps: "Add gap",
};
const RESUME_LOCK = "It's on your resume. Click its dot to take it off first.";

function isOpen(ctx: TreeCtx, key: string, defaultOpen: boolean): boolean {
  return ctx.overrides.get(key) ?? defaultOpen;
}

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
      case "day-note":
        return (
          <FileRow
            key={node.key}
            rowKey={node.key}
            ctx={ctx}
            onEdit={() => ctx.actions.edit(node)}
            onRemove={() => ctx.actions.remove(node)}
            removeLabel="Clear today's notes"
            text={node.text}
          />
        );
      case "resume-line":
        return <ResumeLineRow key={node.key} node={node} ctx={ctx} />;
      case "bullet":
        // A saved bullet is never on the resume (putting it there removes it from About Me), so its dot is hollow.
        return (
          <FileRow
            key={node.key}
            rowKey={node.key}
            ctx={ctx}
            onEdit={() => ctx.actions.edit(node)}
            onRemove={() => ctx.actions.remove(node)}
            removeLabel={`Delete saved bullet: ${node.bullet.text}`}
            membership={<MembershipDot on={false} ctx={ctx} node={node} />}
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
  const open = isOpen(ctx, node.key, true);
  const list = LIST_FOLDERS.find((l) => l === node.id);
  const addKey = list ? `add:list:${list}` : null;
  const adding = addKey !== null && ctx.draft?.key === addKey;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => ctx.actions.toggle(node.key, true)}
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
          {list && addKey && (
            <li key={addKey}>
              {adding ? (
                <DraftForm ctx={ctx} />
              ) : (
                <AddButton
                  label={ADD_LABEL[list]}
                  onClick={() => ctx.actions.startAdd(addKey, { t: "add-list", list }, ADD_LABEL[list])}
                />
              )}
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function ExperienceItem({ node, ctx }: { node: ExperienceNode; ctx: TreeCtx }) {
  // Experiences start collapsed, except one that holds a "New" fact.
  const defaultOpen = hasNewFact(node);
  const open = isOpen(ctx, node.key, defaultOpen);
  const renaming = ctx.draft?.key === node.key;
  const addKey = `add:fact:${node.experience.id}`;
  const { experience } = node;
  const factCount = node.children.filter((c) => c.type === "fact").length;
  const locked = Boolean(experience.entry_id); // on the resume: the server refuses the delete
  return (
    <li>
      {renaming ? (
        <div className="px-1.5 py-1">
          <DraftForm ctx={ctx} />
        </div>
      ) : (
        <div className="group relative flex min-h-[34px] items-start">
          <span className="mt-[3px] shrink-0">
            <MembershipDot on={node.onResume} ctx={ctx} node={node} />
          </span>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => ctx.actions.toggle(node.key, defaultOpen)}
            className={`${ROW} min-w-0 flex-1 items-start whitespace-normal`}
          >
            <span className="mt-[7px] flex shrink-0 items-center gap-2">
              <Caret open={open} />
              <FolderGlyph />
            </span>
            <span className="min-w-0 flex-1 break-words py-0.5 font-medium">
              {node.label}
              {experience.dates && <span className="ml-2 text-[12px] font-normal text-muted">{experience.dates}</span>}
              {experience.location && <span className="ml-2 text-[12px] font-normal text-muted">{experience.location}</span>}
              <span className="ml-2 inline-block whitespace-nowrap text-[12px] font-normal text-muted">
                · {factCount} {factCount === 1 ? "fact" : "facts"}
              </span>
            </span>
          </button>
          <div className={`absolute right-1 top-[3px] flex items-center gap-0.5 rounded-md bg-surface ${REVEAL}`}>
            <button
              type="button"
              onClick={() => ctx.actions.openInTutor(experience.id)}
              className="rounded-md px-1.5 py-1 text-[12px] text-muted hover:bg-surface-2 hover:text-accent"
            >
              Open in tutor
            </button>
            <IconButton label={`Rename ${experience.title}`} onClick={() => ctx.actions.edit(node)}>
              <PencilIcon className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label={`Delete ${experience.title}`}
              danger
              onClick={() => ctx.actions.remove(node)}
              lockedReason={locked ? RESUME_LOCK : undefined}
            >
              <TrashIcon className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        </div>
      )}
      {open && !renaming && (
        <ul className={`${CHILDREN} mt-px`}>
          {nodeItems(node.children, ctx)}
          <li>
            {ctx.draft?.key === addKey ? (
              <DraftForm ctx={ctx} />
            ) : (
              <AddButton
                label="Add fact"
                onClick={() => ctx.actions.startAdd(addKey, { t: "add-fact", experience_id: experience.id }, `Fact for ${experience.title}`)}
              />
            )}
          </li>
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
      pill={
        node.fact.active ? (
          node.isNew ? <span className="shrink-0 rounded-full bg-accent-soft px-2 py-px text-[11px] font-medium text-accent">New</span> : null
        ) : (
          // A draft (a [placeholder] fact) is not read by the tutor until its placeholder is filled in.
          <span className="shrink-0 rounded-full border border-border px-2 py-px text-[11px] font-medium text-muted" title="Not used by the tutor until the placeholder is filled in">
            Draft
          </span>
        )
      }
    />
  );
}

/**
 * A line of the resume. Every line is editable the same way as the rest of About Me (click, type, Enter); the edit
 * changes the resume live. A bullet also gets a membership dot. Tabs in the line show as a dot, so
 * "Lumen Analytics<tab>Seattle" reads "Lumen Analytics · Seattle".
 */
function ResumeLineRow({ node, ctx }: { node: ResumeLineNode; ctx: TreeCtx }) {
  return (
    <FileRow
      rowKey={node.key}
      ctx={ctx}
      onEdit={() => ctx.actions.edit(node)}
      membership={node.isBullet ? <MembershipDot on={node.onResume} ctx={ctx} node={node} /> : null}
      text={node.text.replace(/\t+/g, " · ")}
    />
  );
}

/**
 * A file row: click to edit (the row turns into the draft form). The remove button appears on hover or focus,
 * overlaying the row's right edge, so the text keeps the full width. `membership` is a dot shown before the text.
 */
function FileRow({
  rowKey, ctx, text, pill = null, membership = null, onEdit, onRemove, removeLabel,
}: {
  rowKey: string;
  ctx: TreeCtx;
  text: ReactNode;
  pill?: ReactNode;
  membership?: ReactNode;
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
    <li className="group relative flex min-h-[34px] items-center">
      {membership}
      <button type="button" onClick={onEdit} className={`${ROW} min-w-0 flex-1 py-1 ${onRemove ? "pr-9" : ""}`}>
        <FileGlyph />
        <span className="min-w-0 flex-1 break-words text-[13px] leading-snug">{text}</span>
        {pill}
      </button>
      {onRemove && (
        <div className={`absolute right-1 top-1/2 -translate-y-1/2 ${REVEAL}`}>
          <IconButton label={removeLabel ?? "Delete"} danger onClick={onRemove}>
            <TrashIcon className="h-3.5 w-3.5" />
          </IconButton>
        </div>
      )}
    </li>
  );
}

/**
 * The membership dot: filled when the item is on the resume, hollow when it is not. Connected to the page it is a
 * toggle (aria-pressed). Without the page it only shows the state.
 */
function MembershipDot({ on, ctx, node }: { on: boolean; ctx: TreeCtx; node: TreeNode }) {
  if (!ctx.membership) {
    return (
      <span role="img" aria-label={on ? "On your resume" : "Not on your resume"} className="flex h-8 w-5 shrink-0 items-center justify-center">
        <Dot on={on} />
      </span>
    );
  }
  const label = on ? "On your resume — click to remove" : "Not on your resume — click to add";
  // The only way to toggle membership: a click (or Enter/Space, which a button turns into a click) on this button. The
  // event stops here, so nothing above the dot (a row, a draft, a key handler) can take it as a toggle.
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        ctx.actions.toggleMembership(node);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="flex h-8 w-5 shrink-0 items-center justify-center rounded-md hover:bg-surface-2"
    >
      <Dot on={on} />
    </button>
  );
}

function Dot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`h-2.5 w-2.5 rounded-full border ${on ? "border-accent bg-accent" : "border-muted bg-transparent"}`}
    />
  );
}

/** The inline editor: Enter (or Save) commits, Shift+Enter adds a line in a textarea, Escape cancels. */
function DraftForm({ ctx }: { ctx: TreeCtx }) {
  const draft = ctx.draft;
  if (!draft) return null;
  const multiline = isMultiline(draft.target);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // Keys typed in the editor stay in the editor: they never reach a row, or a membership dot, above it.
    e.stopPropagation();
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

/**
 * A small icon button. `lockedReason` locks it and explains why. A locked button stays in the tab order
 * (aria-disabled, not disabled), does nothing when clicked, and shows the reason as a tooltip on hover or focus, which
 * aria-describedby also points to.
 */
function IconButton({
  label, danger = false, onClick, lockedReason, children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  lockedReason?: string;
  children: ReactNode;
}) {
  const locked = lockedReason !== undefined;
  const reasonId = useId();
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label={label}
        title={locked ? undefined : label}
        aria-disabled={locked || undefined}
        aria-describedby={locked ? reasonId : undefined}
        onClick={locked ? undefined : onClick}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${
          danger ? "hover:text-bad" : "hover:text-fg"
        }`}
      >
        {children}
      </button>
      {locked && (
        <span
          id={reasonId}
          role="tooltip"
          className="pointer-events-none absolute right-0 top-full z-10 mt-1 hidden w-56 rounded-md border border-border bg-surface-2 px-2 py-1 text-left text-[12px] leading-snug text-fg shadow-md group-focus-within:block group-hover:block"
        >
          {lockedReason}
        </span>
      )}
    </span>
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
