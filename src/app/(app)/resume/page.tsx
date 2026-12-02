"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { focusReduce, NO_FOCUS } from "@/lib/tutor/targets";
import { readMasterPanelTab, writeMasterPanelTab } from "@/lib/masterPanelTab";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { bulletTextMap, emptyResume, isEmptyResume, normalizeResume, reconcileIds, resumeDoc, uid, withDoc } from "@/lib/resume";
import { dbErrorMessage, isUniqueViolation } from "@/lib/db";
import { keepMineVersion, mergeResumes, sameJson, saveMasterDocument, type MergeConflict } from "@/lib/master";
import { PAGE_DEFAULTS } from "@/lib/doc/types";
import type { Fact, Resume } from "@/lib/types";
import type { ProposeEdit, StructuralAction } from "@/lib/tutor/actions";
import {
  applyPreparedEdit, GONE_BULLET, GONE_ENTRY, prepareEdit, undoApplied, type AppliedEdit, type DocTarget,
} from "@/lib/tutor/docBridge";
import {
  applyDocOp, inverseLibraryUpdates, libraryPatchOps, structuralNote, type DocOpContext, type LibraryUpdate,
} from "@/lib/tutor/docOps";
import { reduceHistory, resumeKey, type HistoryEntry, type HistorySend } from "@/lib/tutor/libraryHistory";
import { MEMORY_CHANGED_EVENT } from "@/lib/tutor/aboutMeTree";
import type { Memory } from "@/lib/tutor/types";
import { outlineFromDoc } from "@/lib/doc/outline";
import { findParagraph, flattenDoc, setParagraphText } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";
import type { AboutMeProps, DocBridge, TutorRequest, TutorTab } from "@/components/tutor/contracts";
import { TutorPane, type TutorNudge } from "@/components/tutor/TutorPane";
import { TutorSheet, type SheetSnap } from "@/components/tutor/TutorSheet";
import { AboutMe } from "@/components/tutor/AboutMe";
import { openInTutorRequest } from "@/lib/tutor/chips";
import { useEditWatcher, type MaterialChange } from "@/lib/tutor/editWatch";
import { postReact } from "@/lib/tutor/nudgeClient";
import { ResumeDocument, type TypeInRequest } from "@/components/ResumeDocument";
import { EditorSkeleton } from "@/components/EditorSkeleton";
import { REVIEW_SPLIT_KEY, ReviewPanelToggle, SplitPane } from "@/components/SplitPane";
import { EMPTY_FORMAT_STATE, type DocCommands, type DocSelection, type FormatState } from "@/components/editorTypes";
import { FormatMenu } from "@/components/FormatMenus";
import { useResumeActions } from "@/components/ResumeActions";
import {
  countWords, DocToolbar, EditorToolbar, IconButton, MenuBar, MenuBarMenu, StatusBar, useEditorShortcuts, useZoom,
} from "@/components/DocToolbar";
import { MenuItem, MenuSeparator } from "@/components/Menu";
import { PageSetupDialog } from "@/components/PageSetupDialog";
import { EditorCanvas } from "@/components/ZoomFrame";
import { DownloadIcon } from "@/components/icons";
import { ReimportDialog } from "@/components/ReimportDialog";
import { type ImportSource } from "@/components/ResumeImport";
import { FlashToast } from "@/components/FlashToast";
import { resumePlainText } from "@/lib/importReview";
import { getApi, patchApi, postApi } from "@/lib/api";
import { Onboarding } from "@/components/Onboarding";
import { useAccount } from "@/components/account";
import { buildTemplateResume } from "@/lib/resumeTemplate";
import { useFacts } from "@/lib/useFacts";
import { importedBulletFacts } from "@/lib/facts";
import { SaveErrorToast, useAutosaveWithRetry } from "@/lib/useAutosave";
import { LoadingState } from "@/components/ui/loading-state";

const REBUILD_CONFIRM =
  "Rebuild your resume in the app's clean template? Your text is kept; the layout and fonts change. Uses 1 AI analysis.";

/** Re-import keeps bullet ids stable (so jobs' "changes vs master" and linked facts stay right). */
const mergeImport = (prev: Resume, imported: Resume): Resume => reconcileIds(prev, normalizeResume(imported));

/** The experiences and saved bullets the tutor's structural edits read, from the student's memory. */
const libraryFrom = (m: Memory): DocOpContext => ({ experiences: m.experiences, savedBullets: m.saved_bullets });

/** GET /api/tutor/memory as the structural edits' library; null when the load failed. */
async function fetchLibrary(): Promise<DocOpContext | null> {
  const res = await getApi<Memory>("/api/tutor/memory");
  return res.data ? libraryFrom(res.data) : null;
}

type MasterRow = { id: string; content: unknown; updated_at: string };
const MASTER_COLS = "id, content, updated_at";

/** Load the master row, creating an empty one on the first visit. Safe when two tabs do this at once. */
async function loadOrCreateMaster(supabase: SupabaseClient): Promise<MasterRow> {
  const { data, error } = await supabase.from("resumes").select(MASTER_COLS).eq("is_master", true).maybeSingle();
  if (error) throw error;
  if (data) return data as unknown as MasterRow;
  const { data: created, error: e2 } = await supabase
    .from("resumes")
    .insert({ is_master: true, name: "Master resume", content: emptyResume() })
    .select(MASTER_COLS)
    .single();
  if (!e2) return created as unknown as MasterRow;
  if (!isUniqueViolation(e2)) throw e2;
  // Another tab (or a double mount) created it first: use that one.
  const again = await supabase.from("resumes").select(MASTER_COLS).eq("is_master", true).single();
  if (again.error) throw again.error;
  return again.data as unknown as MasterRow;
}

/** `replaced`: the server holds a different resume, so `conflicts` is empty and the banner offers whole versions. */
type Conflict = { server: Resume; serverUpdatedAt: string; conflicts: MergeConflict[]; replaced: boolean };

/**
 * The last file import, or the last rebuild in the clean template: the master as it was before (Undo puts it back),
 * the facts it added (Undo removes them). Shown as a toast with an Undo button for a few seconds.
 */
type ImportReviewState = { fileName: string; before: Resume; addedFacts: Fact[]; rebuilt: boolean };

/** A structural edit's undo entry (libraryHistory): the document before it, for the Undo that puts it back. */
type StructuralPayload = { note: string; previous: Resume };
/** What the server answers to a memory PATCH: the memory, and the saved bullets that op created. */
type MemoryReply = Memory & { created_bullet_ids?: string[] };

/** The library side of a change with the saved-bullet ids its sends created (see LibraryUpdate). */
const withCreated = (u: LibraryUpdate, created: string[]): LibraryUpdate =>
  u.op === "experience.offResume" || u.op === "bullet.offResume" ? { ...u, created_bullet_ids: created } : u;

/** The right panel's tab. On phones the tutor is a sheet over the document (TutorSheet); `tab` only picks its tab there. */
type Tab = "resume" | "tutor" | "about";
/** Desktop: the tutor's two tabs, in the top bar of the right column (ids match TutorPane's panels). */
const DESKTOP_TUTOR_TABS = [["tutor", "Tutor"], ["about", "About Me"]] as const;

/** "Your master resume was changed elsewhere": autosave is paused until the user picks a side. */
function ConflictBanner({
  conflict, busy, onReload, onKeepMine,
}: { conflict: Conflict; busy: boolean; onReload: () => void; onKeepMine: () => void }) {
  const shown = conflict.conflicts.slice(0, 3);
  const more = conflict.conflicts.length - shown.length;
  const replaced = conflict.replaced;
  return (
    <div
      role="alert"
      className="fixed z-40 inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-4 lg:bottom-4 sm:max-w-md rounded-xl border border-bad/50 bg-surface p-4 text-sm shadow-lg space-y-2 max-h-[70dvh] overflow-y-auto"
    >
      <p className="font-semibold text-bad">
        {replaced ? "Your master resume was replaced elsewhere" : "Your master resume was changed elsewhere"}
      </p>
      {replaced ? (
        <p className="text-muted">
          Another tab or device replaced the whole resume (for example with a new import). Nothing here is saved until
          you choose.
        </p>
      ) : (
        <>
          <p className="text-muted">
            Another tab or device changed the same {conflict.conflicts.length === 1 ? "line" : "lines"}. Nothing here is saved
            until you choose.
          </p>
          <ul className="space-y-1">
            {shown.map((c, i) => (
              <li key={i} className="break-words">
                <span className="font-medium">{c.where}</span>
                {(c.local || c.server) && (
                  <span className="block text-xs text-muted">
                    Yours: “{c.local || "(empty)"}” · Theirs: “{c.server || "(empty)"}”
                  </span>
                )}
              </li>
            ))}
            {more > 0 && <li className="text-xs text-muted">and {more} more</li>}
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" className="btn min-h-10 sm:min-h-0 flex-1 sm:flex-none" disabled={busy} onClick={onReload}>
          Reload theirs
        </button>
        <button type="button" className="btn btn-primary min-h-10 sm:min-h-0 flex-1 sm:flex-none" disabled={busy} onClick={onKeepMine}>
          {replaced ? "Keep mine (replace theirs)" : "Keep mine (overwrite)"}
        </button>
      </div>
      <p className="text-xs text-muted">
        {replaced ? (
          <>
            Reload theirs shows their version and drops your unsaved edits here. Keep mine puts this version back over
            theirs, whole; their version is not kept.
          </>
        ) : (
          <>
            Reload theirs shows their version and drops your unsaved edits here. Keep mine saves your version of these
            lines over theirs and keeps their other changes.
          </>
        )}
      </p>
    </div>
  );
}

export default function MasterResumePage() {
  const supabase = useMemo(() => createClient(), []);
  const [id, setId] = useState<string | null>(null);
  /**
   * The content and updated_at as of our last load/save: the merge base. Every save is conditional on
   * this updated_at; if the row changed elsewhere, saveMasterDocument three-way merges against it.
   */
  const base = useRef<{ content: Resume; updatedAt: string } | null>(null);
  /** Set while both sides changed the same thing: autosave is paused until the user picks a side. */
  const [conflict, setConflictState] = useState<Conflict | null>(null);
  const conflictRef = useRef<Conflict | null>(null);
  const setConflict = (c: Conflict | null) => {
    conflictRef.current = c;
    setConflictState(c);
  };
  const [resolving, setResolving] = useState(false);
  /** The master resume. Undo lives in the editor (its own history), so the page keeps plain state. */
  const [resume, setResume] = useState<Resume | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [review, setReview] = useState<ImportReviewState | null>(null);
  /** File > Rebuild in a clean template is waiting on the AI. */
  const [rebuilding, setRebuilding] = useState(false);
  /** The error message the user dismissed; a new message (different text) shows again. */
  const [dismissedError, setDismissedError] = useState("");
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [justImported, setJustImported] = useState(false);
  const [measure, setMeasure] = useState({ pages: 1, overflowLines: 0 });
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [commentEl, setCommentEl] = useState<HTMLDivElement | null>(null);
  /** The document's commands (bold, italic, reset, set a line's style) for the Format menu. */
  const commandsRef = useRef<DocCommands | null>(null);
  /** Formatting state of the caret's line (drives the Format menu's check marks and enabled states). */
  const [formatState, setFormatState] = useState<FormatState>(EMPTY_FORMAT_STATE);
  const [zoom, setZoom] = useZoom("doc");
  const facts = useFacts(supabase);
  const mirrorRef = useRef(facts.mirror);
  mirrorRef.current = facts.mirror;
  /**
   * The bullet or entry the student has attached to their next message (`attached`, the tutor's pill) and the purple
   * "discussing" marker (`marker`, a paragraph id). Only a click in the document or a send that names a target attaches;
   * the tutor's own markers move the box alone (see targets.ts focusReduce).
   */
  const [focus, dispatchFocus] = useReducer(focusReduce, NO_FOCUS);
  /**
   * The last tutor edit put into the document, for the "Applied to your resume" toast's Undo. `n` is new per apply, so a
   * second apply restarts the toast's clock.
   */
  const [applied, setApplied] = useState<{ n: number; change: AppliedEdit } | null>(null);
  /**
   * v2.5: the last structural change the tutor made (its chat note and its history id). The toast offers Undo; the
   * document step is one undoable transaction, and the editor's own Ctrl+Z / Ctrl+Shift+Z move the library with it.
   */
  const [structural, setStructural] = useState<{ n: number; note: string; id: number } | null>(null);
  /** The applied structural edits, oldest first (libraryHistory): what Undo and Redo of each one sends to About Me. */
  const structHistory = useRef<HistoryEntry<StructuralPayload>[]>([]);
  /** Each structural edit's library side (LibraryUpdate[]), by history id; kept even after the entry leaves the stack. */
  const structLibrary = useRef(new Map<number, LibraryUpdate[]>());
  const structSeq = useRef(0);
  /** The library writes run one after another, so an Undo never overtakes the change it undoes. */
  const libraryQueue = useRef<Promise<void>>(Promise.resolve());
  /** v2.5: the type-in reveal for the paragraphs the tutor just put in (ResumeDocument typeIn). */
  const [typeIn, setTypeIn] = useState<TypeInRequest | null>(null);
  const typeInCount = useRef(0);
  /** v2.5: the experiences and saved bullets the structural edits read; loaded from /api/tutor/memory. */
  const library = useRef<DocOpContext | null>(null);
  /** Puts the caret on a bullet and shows its card (see the editor's reveal). */
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  /**
   * The right panel's tab, and on phones and tablets (below lg) which half is shown: "resume" is the document,
   * the others are the tutor's tabs. Both halves stay mounted; the hidden one is only hidden with CSS.
   */
  const [tab, setTab] = useState<Tab>("resume");
  /** The tutor's tab is remembered per device, so a return visit reopens on it. Desktop only: phones start on the document. */
  useLayoutEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) setTab(readMasterPanelTab());
  }, []);
  /** Every pick of the tutor's tabs (the desktop row, the sheet, the pane, "Open in tutor") goes through here, so it sticks. */
  const pickTutorTab = (t: TutorTab) => {
    writeMasterPanelTab(t);
    setTab(t);
  };
  /** Phones: the tutor sheet's snap, and the latest message's first line for its peek bar. */
  const [sheet, setSheet] = useState<SheetSnap>("peek");
  const [latestLine, setLatestLine] = useState<string | null>(null);
  /** The last message the About Me tab asked the tutor to send ("Open in tutor"). The pane sends it once per key. */
  const [tutorRequest, setTutorRequest] = useState<TutorRequest | null>(null);
  /** A nudge from the edit re-check (useEditWatcher), and whether one is waiting for a Tutor tab that isn't visible. */
  const [nudge, setNudge] = useState<TutorNudge | null>(null);
  const [tutorUnseen, setTutorUnseen] = useState(false);
  const nudgeSeq = useRef(0);
  const requestSeq = useRef(0);
  /** The timer that clears the changed bullet's discussing marker. */
  const flashTimer = useRef<number>(0);
  // Print and save shortcuts, and the File/toolbar actions. Hooks run before the early returns below.
  useEditorShortcuts({ onPrint: () => window.print(), onSave: () => {} });
  const actions = useResumeActions(resume ?? emptyResume(), `${resume?.header.name ?? ""} Resume`, { placeholderNotice: true });
  const account = useAccount();
  /** "I don't have a resume yet" is starting: the template is being saved as the master. */
  const startingRef = useRef(false);
  const [email, setEmail] = useState("");
  const latestDoc = useRef<Resume | null>(null);
  latestDoc.current = resume;
  /** A click on a bullet or entry in the document attaches it to the student's next message (and marks it). */
  const onPickInDocument = useCallback((sel: DocSelection) => {
    if (sel.kind === "section") return;
    dispatchFocus({ kind: "attach", target: sel.kind === "bullet" ? { entry_id: sel.entryId, bullet_id: sel.bulletId } : { entry_id: sel.entryId } });
  }, []);
  /** A click on the empty canvas (outside any paragraph) drops the attached focus and the purple box. */
  const onEmptyCanvasPress = useCallback(() => dispatchFocus({ kind: "clear" }), []);

  /**
   * Puts a new document value in place: the editor takes it as one undoable step (Ctrl+Z reverses it too). Any change
   * the student makes this way drops the structural redo side (`keepRedo` is for the Undo of a structural edit itself).
   */
  function commitResume(next: Resume, opts: { keepRedo?: boolean } = {}) {
    latestDoc.current = next;
    if (!opts.keepRedo) structHistory.current = reduceHistory(structHistory.current, { kind: "edit" }).stack;
    setResume(next);
  }

  /**
   * The editor's change. A history step (Ctrl+Z, Ctrl+Shift+Z) may be the Undo or Redo of a structural edit: the document's
   * key says which, and that edit's library side follows (libraryHistory). Any other change clears the redo side.
   */
  function onEditorChange(next: Resume, origin: "history" | "edit") {
    setResume(next);
    if (!structHistory.current.length) return;
    const r = reduceHistory(structHistory.current, origin === "history" ? { kind: "history", doc: resumeKey(next) } : { kind: "edit" });
    structHistory.current = r.stack;
    if (r.sends.length) setStructural(null);
    for (const s of r.sends) sendStructural(s);
  }

  /** The changed bullet's marker: purple "discussing" for a few seconds, so the student sees where it went. */
  function flashBullet(bulletId: string) {
    window.clearTimeout(flashTimer.current);
    dispatchFocus({ kind: "mark", target: { bullet_id: bulletId } });
    flashTimer.current = window.setTimeout(() => dispatchFocus({ kind: "unmark", id: bulletId }), 3000);
  }

  /**
   * The tutor's edit, applied to the document at once as one undoable step: a rewrite replaces its bullet's text, a
   * new bullet is inserted at the end of its entry. The toast offers Undo.
   */
  function applyTutorEdit(edit: ProposeEdit, source: "edit" | "example"): { ok: true } | { ok: false; error: string } {
    const cur = latestDoc.current;
    if (!cur) return { ok: false, error: "The resume isn't loaded yet." };
    const prepared = prepareEdit(cur, edit, source, facts.facts);
    if (!prepared.ok) return prepared;
    const result = applyPreparedEdit(cur, prepared.edit, uid());
    if (!result) return { ok: false, error: prepared.edit.kind === "rewrite" ? GONE_BULLET : GONE_ENTRY };
    commitResume(result.resume);
    revealTyping([result.applied.bullet_id]);
    flashBullet(result.applied.bullet_id);
    setApplied((a) => ({ n: (a?.n ?? 0) + 1, change: result.applied }));
    return { ok: true };
  }

  /** Puts a type-in reveal on the paragraphs the change just inserted (ResumeDocument draws it with the new value). */
  function revealTyping(ids: string[], flash: string[] = []) {
    typeInCount.current += 1;
    setTypeIn({ n: typeInCount.current, ids, flash });
  }

  /**
   * Sends the library side effects of a change, one memory op each. The server checks an entry against the SAVED master,
   * so each op waits for the autosave first, and is retried once after another save (a 409 means the entry was not saved
   * yet). A failed op is logged: the document has already changed.
   */
  async function syncLibrary(updates: LibraryUpdate[], opts: { undo?: boolean } = {}): Promise<LibraryUpdate[]> {
    const list = opts.undo ? inverseLibraryUpdates(updates) : updates;
    if (!list.length) return updates;
    // Let the new document value reach the autosave queue (React commits it), then save it.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    let wrote = false;
    const out: LibraryUpdate[] = [];
    for (const u of list) {
      // The saved bullets this op created (the server's answer), so an Undo can remove exactly those.
      const created: string[] = [];
      for (const op of libraryPatchOps([u])) {
        await settle();
        let res = await patchApi<MemoryReply>("/api/tutor/memory", op);
        if (!res.data) {
          await settle();
          res = await patchApi<MemoryReply>("/api/tutor/memory", op);
        }
        if (res.data) {
          library.current = libraryFrom(res.data);
          created.push(...(res.data.created_bullet_ids ?? []));
          wrote = true;
        } else console.warn("Recording a resume change in About Me failed:", res.error);
      }
      out.push(withCreated(u, created));
    }
    // The library moved (and the master was saved before each op): About Me reloads its memory so its dots are right now.
    if (wrote) window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
    return out;
  }

  /** Queues one job after the library writes already queued; a failed job is logged and the queue moves on. */
  function queueLibrary(job: () => Promise<void>) {
    libraryQueue.current = libraryQueue.current.then(job).catch((e) => console.warn("Recording a resume change in About Me failed:", e));
  }

  /**
   * One history send (libraryHistory): the forward ops of an edit (its apply or its redo) or the inverse (its undo). The
   * forward send records the saved bullets it created, which the inverse then removes.
   */
  function sendStructural({ id, direction }: HistorySend) {
    queueLibrary(async () => {
      const updates = structLibrary.current.get(id) ?? [];
      if (direction === "undo") {
        await syncLibrary(updates, { undo: true });
        return;
      }
      structLibrary.current.set(id, await syncLibrary(updates));
    });
  }

  /**
   * The removed content's neighbour: the nearest non-empty paragraph before the first removed one that is still in the
   * document. It gets the flash, so the removal is seen where it happened.
   */
  function flashNeighbour(before: DocJSON, after: DocJSON, removed: string[]): string[] {
    if (!removed.length) return [];
    const old = flattenDoc(before);
    const first = old.findIndex((p) => removed.includes(p.id));
    const survivors = new Set(flattenDoc(after).map((p) => p.id));
    for (let i = first - 1; i >= 0; i--) {
      if (survivors.has(old[i].id) && old[i].text.trim()) return [old[i].id];
    }
    return [];
  }

  /**
   * The tutor's structural edit (v2.5 §1): one document step (Ctrl+Z reverses it), the reveal on what it inserted, the
   * library ops, and the note. `auto` only says the client applied it on arrival; the change and its Undo are the same.
   */
  function applyStructuralEdit(
    action: StructuralAction,
  ): { ok: true; note: string; undo: () => void; entry_id?: string } | { ok: false; error: string } {
    const cur = latestDoc.current;
    if (!cur) return { ok: false, error: "The resume isn't loaded yet." };
    const ctx = library.current;
    if (!ctx) {
      void fetchLibrary().then((fresh) => {
        if (fresh) library.current = fresh;
      });
      return { ok: false, error: "Your saved experiences are still loading. Try again in a moment." };
    }
    let result: ReturnType<typeof applyDocOp>;
    try {
      result = applyDocOp(cur, action, ctx);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "That edit doesn't fit the resume." };
    }
    const note = structuralNote(action, cur, ctx);
    commitResume(result.resume, { keepRedo: true });
    revealTyping(result.inserted, flashNeighbour(result.previous, resumeDoc(result.resume), result.removed));
    const updates = result.library;
    const id = ++structSeq.current;
    structLibrary.current.set(id, updates);
    const r = reduceHistory(structHistory.current, {
      kind: "apply", id, before: resumeKey(cur), after: resumeKey(result.resume), payload: { note, previous: cur },
    });
    structHistory.current = r.stack;
    setStructural({ n: id, note, id });
    for (const s of r.sends) sendStructural(s);
    // The entry an experience was just placed at, so About Me can show it on the resume before the library answers.
    const placed = updates.find((u): u is Extract<LibraryUpdate, { op: "experience.toResume" }> => u.op === "experience.toResume");
    return { ok: true, note, undo: () => undoStructural(id), entry_id: placed?.entry_id };
  }

  /**
   * Undo of a structural edit (the toast's or the chat's): the document goes back as it was, and About Me follows. Goes
   * through the history like the editor's Ctrl+Z, so the edit is undone once whichever Undo comes first.
   */
  function undoStructural(id: number) {
    const entry = structHistory.current.find((e) => e.id === id);
    const r = reduceHistory(structHistory.current, { kind: "undo", id });
    setStructural(null);
    if (!entry || !r.sends.length) return;
    structHistory.current = r.stack;
    commitResume(entry.payload.previous, { keepRedo: true });
    for (const s of r.sends) sendStructural(s);
  }

  /** Undo of the last applied edit: its bullet gets its old text back, or the bullet it added is removed. */
  function undoLastApply() {
    const a = applied;
    setApplied(null);
    const cur = latestDoc.current;
    if (!a || !cur) return;
    const back = undoApplied(cur, a.change);
    if (back) commitResume(back);
  }

  /**
   * About Me's "Edit in resume": on desktop the bullet (or entry) is focused and the caret goes there; on phones the
   * sheet folds to its peek bar so the document is shown.
   */
  const showInResume = (target: DocTarget) => {
    const id = target.bullet_id ?? target.entry_id;
    if (!id) return;
    if (!window.matchMedia("(min-width: 1024px)").matches) {
      setTab("resume");
      setSheet("peek");
    }
    flashBullet(id);
    setReveal({ id, n: Date.now() });
  };

  /** The tutor re-checks an entry once the student stops editing it; a nudge comes back quietly (spec v2 §1.1). */
  const onMaterialChange = (change: MaterialChange) => {
    void postReact({ entry_id: change.entry_id, bullets: change.bullets }).then((res) => {
      if (res?.message) {
        nudgeSeq.current += 1;
        setNudge({ key: nudgeSeq.current, message: res.message });
      }
    });
  };
  const editWatch = useEditWatcher(resume, onMaterialChange);

  /** What the tutor's panel may do to the document (spec §4.5). */
  const bridge: DocBridge = {
    selection: focus.attached,
    bulletText: (bid) => bulletTextMap(latestDoc.current ?? emptyResume()).get(bid) ?? null,
    targetText: (t) => (t.bullet_id ? (bulletTextMap(latestDoc.current ?? emptyResume()).get(t.bullet_id) ?? null) : t.entry_id ? (findParagraph(resumeDoc(latestDoc.current ?? emptyResume()), t.entry_id)?.text ?? null) : null),
    applyEdit: (edit, opts) => {
      if (edit.bullet_id) editWatch.suppress([edit.bullet_id]);
      return applyTutorEdit(edit, opts.source);
    },
    focus: (target, mode = "mark") => {
      if (!target) dispatchFocus({ kind: "clear" });
      else dispatchFocus(mode === "attach" ? { kind: "attach", target } : { kind: "mark", target });
    },
    pageCount: measure.pages,
    applyStructural: (action) => applyStructuralEdit(action),
    // About Me's live edit of a line on the resume: one document step, no reveal (typing is not a tutor edit).
    setLineText: (paragraphId, text) => {
      const cur = latestDoc.current;
      if (!cur) return false;
      const doc = resumeDoc(cur);
      if (!findParagraph(doc, paragraphId)) return false;
      commitResume(withDoc(cur, setParagraphText(doc, paragraphId, text)));
      return true;
    },
    onResumeIds: () => {
      const ids = new Set<string>();
      const cur = latestDoc.current;
      if (!cur) return ids;
      for (const sec of outlineFromDoc(resumeDoc(cur)).sections) {
        for (const it of sec.items) {
          ids.add(it.id);
          for (const b of it.bullets) ids.add(b.id);
        }
      }
      return ids;
    },
    flushSave: () => settle(),
  };

  // ----- load, autosave and conflicts -----

  useEffect(() => {
    loadOrCreateMaster(supabase).then(
      (row) => {
        const content = normalizeResume(row.content);
        base.current = { content, updatedAt: row.updated_at };
        setId(row.id);
        setResume(content);
      },
      (e: { code?: string; message?: string }) => {
        console.error("Loading the master resume failed:", e);
        setError(dbErrorMessage(e, "load"));
      },
    );
  }, [supabase]);

  // The "Applied to your resume" toast goes on its own after a few seconds (Ctrl+Z still undoes the edit).
  useEffect(() => {
    if (!applied) return;
    const t = setTimeout(() => setApplied(null), 6000);
    return () => clearTimeout(t);
  }, [applied]);

  // The structural edit's toast goes on its own the same way.
  useEffect(() => {
    if (!structural) return;
    const t = setTimeout(() => setStructural(null), 6000);
    return () => clearTimeout(t);
  }, [structural]);

  // The tutor's library for structural edits: loaded once when the page opens (each change refreshes it).
  useEffect(() => {
    void fetchLibrary().then((ctx) => {
      if (ctx) library.current = ctx;
    });
  }, []);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  // The account email prefills the contact line of the clean template.
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ""), () => {});
  }, [supabase]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // The import/rebuild toast and its Undo last 8s. A new import or rebuild (a new `before`) restarts the clock.
  const reviewBefore = review?.before ?? null;
  useEffect(() => {
    if (!reviewBefore) return;
    const t = setTimeout(() => setReview(null), 8000);
    return () => clearTimeout(t);
  }, [reviewBefore]);

  /**
   * Conflict-safe autosave: if the master changed elsewhere since our last load/save (another tab or
   * device, facts or "Save as master" from a job page), three-way merge: changes from both sides are
   * kept and shown here. If both sides changed the same thing, nothing is written and the conflict
   * banner asks which version to keep (autosave stays paused until then).
   */
  const save = useCallback(
    async (r: Resume) => {
      if (!id || !base.current || conflictRef.current) return;
      // Nothing new in the document (e.g. right after a merge, or a retry after the facts step failed).
      if (!sameJson(r, base.current.content)) {
        const out = await saveMasterDocument(supabase, id, r, base.current);
        if (out.kind === "conflict") {
          setConflict({ server: out.server, serverUpdatedAt: out.serverUpdatedAt, conflicts: out.conflicts, replaced: out.replaced });
          return;
        }
        base.current = { content: out.content, updatedAt: out.updatedAt };
        if (out.merged) {
          // Edits typed while this save was in flight are merged on top (base = what we sent).
          setResume((cur) => (!cur ? cur : cur === r ? out.content : mergeResumes(r, cur, out.content).merged));
          setNotice("Merged changes made on another device.");
        }
      }
      // Same save: facts linked to master bullets follow their bullet's text (or become standalone when
      // the bullet is emptied or deleted). Throws on failure, so autosave retries this step too.
      await mirrorRef.current(id, base.current.content);
    },
    [id, supabase],
  );
  const { status, retry, settle } = useAutosaveWithRetry(resume, save);

  // While a conflict is open nothing is saved, so ask before the tab closes.
  useEffect(() => {
    if (!conflict) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [conflict]);

  /** Conflict choice: drop this page's unsaved edits and show the version saved elsewhere. */
  async function reloadTheirs() {
    if (!id || !conflictRef.current) return;
    setResolving(true);
    let next = { content: conflictRef.current.server, updatedAt: conflictRef.current.serverUpdatedAt };
    const { data } = await supabase.from("resumes").select("content, updated_at").eq("id", id).maybeSingle();
    if (data) next = { content: normalizeResume(data.content), updatedAt: (data as { updated_at: string }).updated_at };
    base.current = next;
    setResume(next.content);
    setConflict(null);
    setResolving(false);
    setNotice("Loaded the version saved on your other tab or device.");
  }

  /**
   * Conflict choice: keep this page's version and save it over theirs. For a line conflict that keeps their other
   * changes too; for a replaced resume it is this page's version whole. Rebasing on the server copy makes the next
   * save write exactly that.
   */
  function keepMine() {
    const c = conflictRef.current;
    if (!c || !base.current || !resume) return;
    const merged = keepMineVersion(base.current.content, resume, c.server);
    base.current = { content: c.server, updatedAt: c.serverUpdatedAt };
    setConflict(null);
    setResume({ ...merged }); // a new value, so autosave runs
  }

  if (error && !resume) return <p className="text-bad">{error}</p>;
  if (!resume) return <EditorSkeleton kind="master" />;
  // The tutor's counts of the master (entries and bullets), from the document as it is now.
  const outline = outlineFromDoc(resumeDoc(resume));
  const outlineCounts = {
    experienceCount: outline.sections.reduce((n, s) => n + s.items.length, 0),
    bulletCount: outline.sections.reduce((n, s) => n + s.items.reduce((k, it) => k + it.bullets.length, 0), 0),
  };

  const empty = isEmptyResume(resume);
  /** Puts an import (or a rebuild) on the master, merged so bullets keep their ids; returns the new master. */
  const takeImport = (r: Resume): Resume => {
    const next = mergeImport(latestDoc.current ?? resume, r);
    setResume(next);
    return next;
  };
  /**
   * Every bullet you imported is a fact the AI can use, linked to its bullet (it follows your edits). The facts
   * that were actually added are reported back, so Undo can remove them again.
   */
  const linkImportFacts = (next: Resume, onAdded: (added: Fact[]) => void) => {
    if (!id) return;
    void facts.add(importedBulletFacts(next, id, facts.facts)).then((added) => {
      if (added?.length) onAdded(added);
    });
  };
  const addReviewFacts = (before: Resume, added: Fact[]) =>
    setReview((cur) => (cur && cur.before === before ? { ...cur, addedFacts: [...cur.addedFacts, ...added] } : cur));
  const onImported = (r: Resume, source?: ImportSource) => {
    const before = resume;
    const next = takeImport(r);
    setImportOpen(false);
    if (empty) setJustImported(true);
    if (!source) {
      setReview(null);
      linkImportFacts(next, () => {});
      return;
    }
    setReview({ fileName: source.fileName, before, addedFacts: [], rebuilt: false });
    linkImportFacts(next, (added) => addReviewFacts(before, added));
  };
  /** File > Rebuild in a clean template: the document's text (edits kept) is rebuilt in the app's template. */
  const rebuildInTemplate = async () => {
    const current = latestDoc.current;
    if (!current || rebuilding || !window.confirm(REBUILD_CONFIRM)) return;
    const text = resumePlainText(current.doc);
    if (!text) {
      setDismissedError("");
      setError("There is no text to rebuild.");
      return;
    }
    setRebuilding(true);
    const { data, error: apiError } = await postApi<{ resume: Resume }>("/api/parse-resume", { text });
    setRebuilding(false);
    if (apiError || !data) {
      setDismissedError("");
      setError(apiError ?? "Couldn't rebuild the resume. Try again.");
      return;
    }
    // Undo goes back to the document as it was when the rebuild landed (its edits included).
    const before = latestDoc.current ?? current;
    const next = takeImport(data.resume);
    setReview({ fileName: "", before, addedFacts: [], rebuilt: true });
    linkImportFacts(next, (added) => addReviewFacts(before, added));
  };
  /** Undo for the toast: the master as it was before the import or rebuild, and without the facts it added. */
  const undoReview = () => {
    if (!review) return;
    setResume(review.before);
    if (!review.rebuilt) setJustImported(false);
    if (review.addedFacts.length) void facts.remove(review.addedFacts.map((f) => f.id));
    setReview(null);
  };
  /**
   * "I don't have a resume yet": the clean template becomes the master, saved on the server now (the tutor reads the
   * server copy for its opener), with build mode on (resumeTemplate.ts). The tutor then builds it with the student.
   */
  const startFromTemplate = async () => {
    if (!id || !base.current || startingRef.current) return;
    startingRef.current = true;
    try {
      const flag = await patchApi("/api/tutor/memory", { op: "profile", settings: { build_mode: true } });
      if (flag.error) throw new Error(flag.error);
      const next = buildTemplateResume({ name: account?.profileName ?? "", email });
      const out = await saveMasterDocument(supabase, id, next, base.current);
      if (out.kind !== "saved") throw new Error("Your master resume changed elsewhere. Reload the page and try again.");
      base.current = { content: out.content, updatedAt: out.updatedAt };
      setResume(out.content);
    } catch (e) {
      setDismissedError("");
      setError(e instanceof Error ? e.message : "Couldn't start the resume. Try again.");
    } finally {
      startingRef.current = false;
    }
  };
  /** The next-step notice (after an import), above the tutor. */
  const notices = justImported ? (
    <div className="shrink-0 space-y-4 px-4 pt-4 text-[15px] sm:px-6">
      <section aria-label="Next step" className="space-y-2 text-[15px]">
        <p className="font-medium text-fg">Step 1 done — your master resume is ready.</p>
        <p className="text-muted">Check it, then add the first job you want to tailor it for.</p>
        <p className="text-[13px]">
          <Link href="/" className="text-fg underline underline-offset-2">Next: add a job →</Link>
        </p>
      </section>
    </div>
  ) : null;

  /** One error toast at a time (until dismissed); the import or rebuild toast; then the notice. Most urgent first. */
  const errorText = error || actions.error;
  const errorToast = !!errorText && errorText !== dismissedError;

  const topBar = (
    <DocToolbar>
      {/* Phones: the menus wrap onto a second line and get smaller padding, so each popup stays on screen. */}
      <div className="ml-2 whitespace-normal sm:whitespace-nowrap [&>div]:gap-0 [&_button[aria-haspopup]]:px-1.5 [&_[role=menu]]:min-w-44 sm:[&>div]:gap-0.5 sm:[&_button[aria-haspopup]]:px-2 sm:[&_[role=menu]]:min-w-56">
        <MenuBar>
          <MenuBarMenu label="File">
            <MenuItem onSelect={() => void actions.download()} disabled={actions.busy}>
              Download PDF
            </MenuItem>
            <MenuItem onSelect={() => void actions.copy()}>Copy as text</MenuItem>
            <MenuItem onSelect={() => window.print()} shortcut="Ctrl+P">Print…</MenuItem>
            <MenuItem onSelect={() => setPageSetupOpen(true)} disabled={!resume}>
              Page setup…
            </MenuItem>
            <MenuSeparator />
            <MenuItem onSelect={() => setImportOpen(true)}>Re-import resume</MenuItem>
            <MenuItem onSelect={() => void rebuildInTemplate()} disabled={empty || rebuilding}>
              {rebuilding ? <LoadingState label="Rebuilding" /> : "Rebuild in a clean template…"}
            </MenuItem>
          </MenuBarMenu>
          <FormatMenu commandsRef={commandsRef} fmt={formatState} />
        </MenuBar>
      </div>
      <ReviewPanelToggle placement="editor" />
    </DocToolbar>
  );

  const tutorTab: TutorTab = tab === "about" ? "about" : "tutor";
  /** About Me's "Open in tutor": switch to the Tutor tab and ask about that experience. */
  const openInTutor: AboutMeProps["onOpenInTutor"] = (target) => {
    requestSeq.current += 1;
    setTutorRequest({ key: requestSeq.current, ...openInTutorRequest(target) });
    pickTutorTab("tutor");
    setSheet((s) => (s === "peek" ? "half" : s));
  };

  // Onboarding (an empty master isn't a document yet) takes the whole canvas. Otherwise the page is the editor's split:
  // the document on the left, the tutor on the right; phones show one of them at a time.
  return (
    // Phones: fill the viewport above the bottom tab bar (header + pb-16 in the app layout), so no grey band shows under the
    // document. The document keeps its growing page; the tutor is a sheet over it (TutorSheet), so nothing here sizes for it.
    <div className="flex flex-col min-h-[calc(100dvh-7rem)] sm:min-h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-0">
      {empty ? (
        // No document yet: no editor toolbar (File / Format) on the white canvas, only the onboarding.
        <div className="min-h-0 flex-1 lg:overflow-y-auto">
          <div className="mx-auto w-full max-w-[860px] space-y-3 px-4 pb-6 pt-4 sm:px-8">
            <Onboarding onImported={onImported} onBuild={() => void startFromTemplate()} />
          </div>
        </div>
      ) : (
        <SplitPane storageKey={REVIEW_SPLIT_KEY}>
          <section className={`flex min-w-0 flex-col lg:min-h-0 ${tab === "resume" ? "flex-1" : "max-lg:flex-none"}`}>
            <div className="sticky top-0 z-10 shrink-0">{topBar}</div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="shrink-0">
                <EditorToolbar>
                  {/* The formatting controls portal in here. */}
                  <div ref={setSlot} className="flex shrink-0 items-center" />
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <IconButton label={actions.busy ? "Building PDF…" : "Download PDF"} onClick={() => void actions.download()} disabled={actions.busy}>
                      <DownloadIcon />
                    </IconButton>
                  </div>
                </EditorToolbar>
              </div>
              <EditorCanvas
                zoom={zoom}
                className="min-w-0 flex-1 pb-6 max-lg:pb-36 lg:min-h-0 lg:overflow-auto quiet-scroll"
                onBackgroundPress={onEmptyCanvasPress}
              >
                <ResumeDocument
                  value={resume}
                  onChange={onEditorChange}
                  mode="master"
                  reveal={reveal}
                  typeIn={typeIn}
                  onMeasure={setMeasure}
                  actionsSlot={slot}
                  commentSlot={commentEl}
                  onPick={onPickInDocument}
                  onEmptyPress={onEmptyCanvasPress}
                  commandsRef={commandsRef}
                  onFormatStateChange={setFormatState}
                  focusId={focus.marker}
                />
              </EditorCanvas>
              <StatusBar
                pages={measure.pages}
                words={countWords(resume)}
                zoom={zoom}
                onZoom={setZoom}
              />
            </div>
          </section>

          {/* The tutor column: on desktop the right column, on phones a bottom sheet over the document (TutorSheet). Its
              tab row is desktop only; the sheet draws its own phone header. */}
          <TutorSheet snap={sheet} onSnap={setSheet} tab={tutorTab} onTab={pickTutorTab} latestLine={latestLine}>
            <div className="hidden app-bar shrink-0 items-stretch border-b border-border pl-6 pr-1.5 lg:flex">
              {/* The tutor's tabs, in the bar's own row (desktop only: on phones the page's tab row above drives `tab`). */}
              <div role="tablist" aria-label="Right pane" className="flex min-w-0 flex-1 items-stretch gap-4">
                {DESKTOP_TUTOR_TABS.map(([key, label]) => {
                  const active = tutorTab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      id={`tutor-tab-${key}`}
                      aria-selected={active}
                      aria-controls={`tutor-panel-${key}`}
                      onClick={() => pickTutorTab(key)}
                      className={`relative -mb-px flex shrink-0 items-center whitespace-nowrap pb-[1.5px] px-0.5 text-[13px] transition-colors ${
                        active ? "text-fg" : "text-muted hover:text-fg"
                      }`}
                    >
                      {label}
                      {key === "tutor" && tutorUnseen ? <span role="img" aria-label="New message from the tutor" className="ml-1.5 h-1.5 w-1.5 rounded-full bg-accent" /> : null}
                      {active ? <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
                    </button>
                  );
                })}
              </div>
              <ReviewPanelToggle placement="panel" />
            </div>
            {notices}
            {/* A bullet's card (its pending suggestion's Accept and Reject, or its placeholders). On phones, while the document
                shows, it is a sheet over the document, as on the job page. */}
            <div
              ref={setCommentEl}
              className="empty:hidden shrink-0 px-4 pt-4 sm:px-6 max-lg:fixed max-lg:inset-x-2 max-lg:bottom-[calc(var(--sheet-h)+4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:max-h-[45dvh] max-lg:overflow-y-auto max-lg:rounded-lg max-lg:shadow-lg"
            />
            <div className="flex min-h-0 flex-1 flex-col">
              <TutorPane
                bridge={bridge}
                tab={tutorTab}
                onTab={pickTutorTab}
                showTabs={false}
                outline={outlineCounts}
                aboutMe={<AboutMe onOpenInTutor={openInTutor} master={resume} onShowInResume={showInResume} bridge={bridge} />}
                request={tutorRequest}
                nudge={nudge}
                onUnseenChange={setTutorUnseen}
                onLatestLine={setLatestLine}
              />
            </div>
          </TutorSheet>
        </SplitPane>
      )}

      {importOpen && <ReimportDialog onImported={onImported} onClose={() => setImportOpen(false)} />}
      {pageSetupOpen && resume && (
        <PageSetupDialog
          page={resume.page ?? PAGE_DEFAULTS}
          onApply={(page) => setResume((cur) => (cur ? { ...cur, page } : cur))}
          onClose={() => setPageSetupOpen(false)}
        />
      )}
      {/* Toasts: one at a time, most urgent first. Errors stay until dismissed; the rest go on their own. */}
      {errorToast ? (
        <FlashToast
          message={errorText}
          tone="bad"
          raised={status === "error" || !!conflict}
          onClose={() => setDismissedError(errorText)}
        />
      ) : structural ? (
        <FlashToast
          key={`structural-${structural.n}`}
          message={`Edited your resume: ${structural.note}`}
          raised={status === "error" || !!conflict}
          action={{ label: "Undo", onClick: () => undoStructural(structural.id) }}
          onClose={() => setStructural(null)}
        />
      ) : applied ? (
        <FlashToast
          key={applied.n}
          message="Applied to your resume"
          raised={status === "error" || !!conflict}
          action={{ label: "Undo", onClick: undoLastApply }}
          onClose={() => setApplied(null)}
        />
      ) : review ? (
        <FlashToast
          message={review.rebuilt ? "Rebuilt in the clean template" : `Imported ${review.fileName}`}
          raised={status === "error" || !!conflict}
          action={{ label: "Undo", onClick: undoReview }}
          onClose={() => setReview(null)}
        />
      ) : actions.unconfirmed > 0 ? (
        // Export warning (non-blocking): the download waits here, and "Download anyway" starts it.
        <FlashToast
          message={`${actions.unconfirmed} ${actions.unconfirmed === 1 ? "placeholder" : "placeholders"} still in your resume`}
          raised={status === "error" || !!conflict}
          action={{ label: "Download anyway", onClick: () => void actions.downloadAnyway() }}
          onClose={actions.dismissUnconfirmed}
        />
      ) : notice ? (
        <FlashToast
          message={notice}
          raised={status === "error" || !!conflict}
          onClose={() => setNotice("")}
        />
      ) : null}
      {/* Fixed "Not saved — retrying…" notice; visible even when the toolbar has scrolled away on phones. */}
      {conflict ? (
        <ConflictBanner conflict={conflict} busy={resolving} onReload={reloadTheirs} onKeepMine={keepMine} />
      ) : (
        <SaveErrorToast status={status} onRetry={retry} />
      )}
    </div>
  );
}
