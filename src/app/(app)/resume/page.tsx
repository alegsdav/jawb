"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { bulletTextMap, emptyResume, isEmptyResume, normalizeResume, reconcileIds, resumeDoc, uid } from "@/lib/resume";
import { dbErrorMessage, isUniqueViolation } from "@/lib/db";
import { keepMineVersion, mergeResumes, sameJson, saveMasterDocument, type MergeConflict } from "@/lib/master";
import { PAGE_DEFAULTS } from "@/lib/doc/types";
import type { Fact, Resume } from "@/lib/types";
import type { ProposeEdit } from "@/lib/tutor/actions";
import {
  applyPreparedEdit, GONE_BULLET, GONE_ENTRY, prepareEdit, undoApplied, type AppliedEdit, type DocTarget,
} from "@/lib/tutor/docBridge";
import { outlineFromDoc } from "@/lib/doc/outline";
import type { AboutMeProps, DocBridge, TutorRequest, TutorTab } from "@/components/tutor/contracts";
import { TutorPane, type TutorNudge } from "@/components/tutor/TutorPane";
import { AboutMe } from "@/components/tutor/AboutMe";
import { openInTutorRequest } from "@/lib/tutor/chips";
import { useEditWatcher, type MaterialChange } from "@/lib/tutor/editWatch";
import { postReact } from "@/lib/tutor/nudgeClient";
import { ResumeDocument } from "@/components/ResumeDocument";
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
import { postApi } from "@/lib/api";
import { Builder } from "@/components/Builder";
import { Onboarding } from "@/components/Onboarding";
import { useFacts } from "@/lib/useFacts";
import { importedBulletFacts } from "@/lib/facts";
import { SaveErrorToast, useAutosaveWithRetry } from "@/lib/useAutosave";
import { LoadingState } from "@/components/ui/loading-state";

const REBUILD_CONFIRM =
  "Rebuild your resume in the app's clean template? Your text is kept; the layout and fonts change. Uses 1 AI analysis.";

/** Re-import keeps bullet ids stable (so jobs' "changes vs master" and linked facts stay right). */
const mergeImport = (prev: Resume, imported: Resume): Resume => reconcileIds(prev, normalizeResume(imported));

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

/** The master's tabs on a phone: the document, then the tutor's two tabs. Desktop shows the document and the tutor side by side. */
type Tab = "resume" | "tutor" | "about";
const PHONE_TABS = [["resume", "Resume"], ["tutor", "Tutor"], ["about", "About me"]] as const;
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
  /** The first draft from the builder is in: its notice shows above the tutor until dismissed. */
  const [built, setBuilt] = useState(false);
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
  /** What the student has selected in the document (the tutor reads it through the bridge). */
  const [selection, setSelection] = useState<DocTarget | null>(null);
  /** The bullet or entry the tutor is discussing: its paragraph gets the discussing marker. */
  const [discussing, setDiscussing] = useState<string | null>(null);
  /**
   * The last tutor edit put into the document, for the "Applied to your resume" toast's Undo. `n` is new per apply, so a
   * second apply restarts the toast's clock.
   */
  const [applied, setApplied] = useState<{ n: number; change: AppliedEdit } | null>(null);
  /** Puts the caret on a bullet and shows its card (see the editor's reveal). */
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  /**
   * The right panel's tab, and on phones and tablets (below lg) which half is shown: "resume" is the document,
   * the others are the tutor's tabs. Both halves stay mounted; the hidden one is only hidden with CSS.
   */
  const [tab, setTab] = useState<Tab>("resume");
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
  /** Onboarding: "I don't have a resume yet" opens the builder. */
  const [building, setBuilding] = useState(false);
  const [email, setEmail] = useState("");
  const latestDoc = useRef<Resume | null>(null);
  latestDoc.current = resume;
  const onSelection = useCallback((sel: DocSelection | null) => {
    if (!sel || sel.kind === "section") {
      setSelection(null);
      return;
    }
    setSelection(sel.kind === "bullet" ? { entry_id: sel.entryId, bullet_id: sel.bulletId } : { entry_id: sel.entryId });
  }, []);

  /** Puts a new document value in place: the editor takes it as one undoable step (Ctrl+Z reverses it too). */
  function commitResume(next: Resume) {
    latestDoc.current = next;
    setResume(next);
  }

  /** The changed bullet's marker: purple "discussing" for a few seconds, so the student sees where it went. */
  function flashBullet(bulletId: string) {
    window.clearTimeout(flashTimer.current);
    setDiscussing(bulletId);
    flashTimer.current = window.setTimeout(() => setDiscussing((d) => (d === bulletId ? null : d)), 3000);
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
    flashBullet(result.applied.bullet_id);
    setApplied((a) => ({ n: (a?.n ?? 0) + 1, change: result.applied }));
    return { ok: true };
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
   * document tab is shown first (the tutor's panel is not the document).
   */
  const showInResume = (target: DocTarget) => {
    const id = target.bullet_id ?? target.entry_id;
    if (!id) return;
    if (!window.matchMedia("(min-width: 1024px)").matches) setTab("resume");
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
    selection,
    bulletText: (bid) => bulletTextMap(latestDoc.current ?? emptyResume()).get(bid) ?? null,
    applyEdit: (edit, opts) => {
      if (edit.bullet_id) editWatch.suppress([edit.bullet_id]);
      return applyTutorEdit(edit, opts.source);
    },
    focus: (target) => setDiscussing(target ? (target.bullet_id ?? target.entry_id ?? null) : null),
    pageCount: measure.pages,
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

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  // The account email prefills the builder's contact details.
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
  const { status, retry } = useAutosaveWithRetry(resume, save);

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
  /** The builder's draft becomes the master; its "what did you do" answers are already facts. */
  const onBuilt = (r: Resume, saved: Fact[]) => {
    setResume(normalizeResume(r));
    facts.absorb(saved);
    setBuilding(false);
    setBuilt(true);
  };
  /** The first-draft and next-step notices, above the tutor. */
  const notices = built || justImported ? (
    <div className="shrink-0 space-y-4 px-4 pt-4 text-[15px] sm:px-6">
      {built && (
        <section aria-labelledby="built-heading" className="space-y-2 text-[15px]">
          <h2 id="built-heading" className="font-medium text-fg">Your first draft is ready.</h2>
          <p className="text-muted">
            It uses only what you told us. Replace each [placeholder] with a real number. Ask the tutor to go deeper on any
            experience: a few quick questions help you find numbers worth adding.
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
            <Link href="/" className="text-fg underline underline-offset-2">Next: add a job →</Link>
            <button type="button" className="text-muted underline underline-offset-2 hover:text-fg" onClick={() => setBuilt(false)}>
              Dismiss
            </button>
          </div>
        </section>
      )}
      {justImported && (
        <section aria-label="Next step" className="space-y-2 text-[15px]">
          <p className="font-medium text-fg">Step 1 done — your master resume is ready.</p>
          <p className="text-muted">Check it, then add the first job you want to tailor it for.</p>
          <p className="text-[13px]">
            <Link href="/" className="text-fg underline underline-offset-2">Next: add a job →</Link>
          </p>
        </section>
      )}
    </div>
  ) : null;

  /** One error toast at a time (until dismissed); the import or rebuild toast; then the notice. Most urgent first. */
  const errorText = error || actions.error;
  const errorToast = !!errorText && errorText !== dismissedError;

  /** A row of quiet text tabs (13px, the active one underlined). */
  const tabList = (tabs: readonly (readonly [Tab, string])[], current: Tab, className: string) => (
    <div role="tablist" aria-label="Resume sections" className={className}>
      {tabs.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={current === key}
          onClick={() => setTab(key)}
          className={`-mb-px flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-[1.5px] px-0.5 text-[13px] transition-colors ${
            current === key ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg"
          }`}
        >
          {label}
          {key === "tutor" && tutorUnseen ? <span role="img" aria-label="New message from the tutor" className="h-1.5 w-1.5 rounded-full bg-accent" /> : null}
        </button>
      ))}
    </div>
  );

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
    setTab("tutor");
  };

  // Onboarding (an empty master isn't a document yet) takes the whole canvas. Otherwise the page is the editor's split:
  // the document on the left, the tutor on the right; phones show one of them at a time.
  return (
    // Phones: fill the viewport above the bottom tab bar (header + pb-16 in the app layout), so no grey band shows under the document.
    // On a tutor tab the phone height is definite (the viewport between the app bar and the bottom tabs), so the tutor's
    // thread can scroll inside it with the composer and chips pinned under it. The document keeps its growing page.
    <div
      className={`flex flex-col lg:h-full lg:min-h-0 ${
        tab === "resume"
          ? "min-h-[calc(100dvh-7rem)] sm:min-h-[calc(100dvh-7.5rem)]"
          : "max-lg:h-[calc(100dvh-7rem)] max-lg:min-h-0 sm:max-lg:h-[calc(100dvh-7.5rem)]"
      }`}
    >
      {empty ? (
        <>
          {topBar}
          <div className="min-h-0 flex-1 lg:overflow-y-auto">
            <div className="mx-auto w-full max-w-[860px] space-y-3 px-4 pb-6 pt-4 sm:px-8">
              {building ? (
                <Builder email={email} onBuilt={onBuilt} onCancel={() => setBuilding(false)} />
              ) : (
                <Onboarding onImported={onImported} onBuild={() => setBuilding(true)} />
              )}
            </div>
          </div>
        </>
      ) : (
        <SplitPane storageKey={REVIEW_SPLIT_KEY}>
          <section className={`flex min-w-0 flex-col lg:min-h-0 ${tab === "resume" ? "flex-1" : "max-lg:flex-none"}`}>
            {/* Sticky together: on phones the tab row sits under the menus. */}
            <div className="sticky top-0 z-10 shrink-0">
              {topBar}
              <div className="flex h-9 items-center border-b border-border bg-surface px-3 lg:hidden">
                {tabList(PHONE_TABS, tab, "flex h-full min-w-0 flex-1 items-stretch gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}
              </div>
            </div>

            <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${tab === "resume" ? "" : "max-lg:hidden"}`}>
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
              <EditorCanvas zoom={zoom} className="min-w-0 flex-1 pb-6 lg:min-h-0 lg:overflow-auto">
                <ResumeDocument
                  value={resume}
                  onChange={setResume}
                  mode="master"
                  reveal={reveal}
                  onMeasure={setMeasure}
                  actionsSlot={slot}
                  commentSlot={commentEl}
                  onSelectionChange={onSelection}
                  commandsRef={commandsRef}
                  onFormatStateChange={setFormatState}
                  focusId={discussing}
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

          {/* The tutor column. Its tab row is desktop only (phones have the row above); on phones it's hidden while the
              document shows, but kept, so a bullet's card can still be portalled into it. */}
          <section
            className={`flex min-w-0 flex-col lg:min-h-0 ${
              tab === "resume" ? "max-lg:invisible max-lg:h-0 max-lg:overflow-hidden" : "max-lg:min-h-0 max-lg:flex-1"
            }`}
          >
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
                      onClick={() => setTab(key)}
                      className={`-mb-px flex shrink-0 items-center whitespace-nowrap border-b-[1.5px] px-0.5 text-[13px] transition-colors ${
                        active ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg"
                      }`}
                    >
                      {label}
                      {key === "tutor" && tutorUnseen ? <span role="img" aria-label="New message from the tutor" className="ml-1.5 h-1.5 w-1.5 rounded-full bg-accent" /> : null}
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
              className={`empty:hidden shrink-0 px-4 pt-4 sm:px-6 ${
                tab === "resume"
                  ? "max-lg:visible max-lg:fixed max-lg:inset-x-2 max-lg:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:max-h-[45dvh] max-lg:overflow-y-auto max-lg:rounded-lg max-lg:shadow-lg"
                  : ""
              }`}
            />
            <div className="flex min-h-0 flex-1 flex-col">
              <TutorPane
                bridge={bridge}
                tab={tutorTab}
                onTab={(t) => setTab(t)}
                showTabs={false}
                outline={outlineCounts}
                aboutMe={<AboutMe onOpenInTutor={openInTutor} master={resume} onShowInResume={showInResume} />}
                request={tutorRequest}
                nudge={nudge}
                onUnseenChange={setTutorUnseen}
              />
            </div>
          </section>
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
