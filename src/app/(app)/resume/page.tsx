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
import { resumeFileBase } from "@/lib/fileName";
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

const mergeImport = (prev: Resume, imported: Resume): Resume => reconcileIds(prev, normalizeResume(imported));

const libraryFrom = (m: Memory): DocOpContext => ({ experiences: m.experiences, savedBullets: m.saved_bullets });

async function fetchLibrary(): Promise<DocOpContext | null> {
  const res = await getApi<Memory>("/api/tutor/memory");
  return res.data ? libraryFrom(res.data) : null;
}

type MasterRow = { id: string; content: unknown; updated_at: string };
const MASTER_COLS = "id, content, updated_at";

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
  const again = await supabase.from("resumes").select(MASTER_COLS).eq("is_master", true).single();
  if (again.error) throw again.error;
  return again.data as unknown as MasterRow;
}

type Conflict = { server: Resume; serverUpdatedAt: string; conflicts: MergeConflict[]; replaced: boolean };

type ImportReviewState = { fileName: string; before: Resume; addedFacts: Fact[]; rebuilt: boolean };

type StructuralPayload = { note: string; previous: Resume };
type MemoryReply = Memory & { created_bullet_ids?: string[] };

const withCreated = (u: LibraryUpdate, created: string[]): LibraryUpdate =>
  u.op === "experience.offResume" || u.op === "bullet.offResume" ? { ...u, created_bullet_ids: created } : u;

type Tab = "resume" | "tutor" | "about";
const DESKTOP_TUTOR_TABS = [["tutor", "Tutor"], ["about", "About Me"]] as const;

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
  const base = useRef<{ content: Resume; updatedAt: string } | null>(null);
  const [conflict, setConflictState] = useState<Conflict | null>(null);
  const conflictRef = useRef<Conflict | null>(null);
  const setConflict = (c: Conflict | null) => {
    conflictRef.current = c;
    setConflictState(c);
  };
  const [resolving, setResolving] = useState(false);
  const [resume, setResume] = useState<Resume | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [review, setReview] = useState<ImportReviewState | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [dismissedError, setDismissedError] = useState("");
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [justImported, setJustImported] = useState(false);
  const [measure, setMeasure] = useState({ pages: 1, overflowLines: 0 });
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [commentEl, setCommentEl] = useState<HTMLDivElement | null>(null);
  const commandsRef = useRef<DocCommands | null>(null);
  const [formatState, setFormatState] = useState<FormatState>(EMPTY_FORMAT_STATE);
  const [zoom, setZoom] = useZoom("doc");
  const facts = useFacts(supabase);
  const mirrorRef = useRef(facts.mirror);
  mirrorRef.current = facts.mirror;
  const [focus, dispatchFocus] = useReducer(focusReduce, NO_FOCUS);
  const [applied, setApplied] = useState<{ n: number; change: AppliedEdit } | null>(null);
  const [structural, setStructural] = useState<{ n: number; note: string; id: number } | null>(null);
  const structHistory = useRef<HistoryEntry<StructuralPayload>[]>([]);
  const structLibrary = useRef(new Map<number, LibraryUpdate[]>());
  const structSeq = useRef(0);
  const libraryQueue = useRef<Promise<void>>(Promise.resolve());
  const [typeIn, setTypeIn] = useState<TypeInRequest | null>(null);
  const typeInCount = useRef(0);
  const library = useRef<DocOpContext | null>(null);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [tab, setTab] = useState<Tab>("resume");
  useLayoutEffect(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) setTab(readMasterPanelTab());
  }, []);
  const pickTutorTab = (t: TutorTab) => {
    writeMasterPanelTab(t);
    setTab(t);
  };
  const [sheet, setSheet] = useState<SheetSnap>("peek");
  const [latestLine, setLatestLine] = useState<string | null>(null);
  const [tutorRequest, setTutorRequest] = useState<TutorRequest | null>(null);
  const [nudge, setNudge] = useState<TutorNudge | null>(null);
  const [tutorUnseen, setTutorUnseen] = useState(false);
  const nudgeSeq = useRef(0);
  const requestSeq = useRef(0);
  const flashTimer = useRef<number>(0);
  useEditorShortcuts({ onPrint: () => window.print(), onSave: () => {} });
  const headerName = resume?.header.name;
  const masterFileName = useCallback(() => resumeFileBase({ name: headerName, label: "Resume", date: new Date() }), [headerName]);
  const actions = useResumeActions(resume ?? emptyResume(), masterFileName, { placeholderNotice: true });
  const account = useAccount();
  const startingRef = useRef(false);
  const [email, setEmail] = useState("");
  const latestDoc = useRef<Resume | null>(null);
  latestDoc.current = resume;
  const onPickInDocument = useCallback((sel: DocSelection) => {
    if (sel.kind === "section") return;
    dispatchFocus({ kind: "attach", target: sel.kind === "bullet" ? { entry_id: sel.entryId, bullet_id: sel.bulletId } : { entry_id: sel.entryId } });
  }, []);
  const onEmptyCanvasPress = useCallback(() => dispatchFocus({ kind: "clear" }), []);

  function commitResume(next: Resume, opts: { keepRedo?: boolean } = {}) {
    latestDoc.current = next;
    if (!opts.keepRedo) structHistory.current = reduceHistory(structHistory.current, { kind: "edit" }).stack;
    setResume(next);
  }

  function onEditorChange(next: Resume, origin: "history" | "edit") {
    latestDoc.current = next;
    setResume(next);
    if (!structHistory.current.length) return;
    const r = reduceHistory(structHistory.current, origin === "history" ? { kind: "history", doc: resumeKey(next) } : { kind: "edit" });
    structHistory.current = r.stack;
    if (r.sends.length) setStructural(null);
    for (const s of r.sends) sendStructural(s);
  }

  function flashBullet(bulletId: string) {
    window.clearTimeout(flashTimer.current);
    dispatchFocus({ kind: "mark", target: { bullet_id: bulletId } });
    flashTimer.current = window.setTimeout(() => dispatchFocus({ kind: "unmark", id: bulletId }), 3000);
  }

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

  function revealTyping(ids: string[], flash: string[] = []) {
    typeInCount.current += 1;
    setTypeIn({ n: typeInCount.current, ids, flash });
  }

  async function syncLibrary(updates: LibraryUpdate[], opts: { undo?: boolean } = {}): Promise<LibraryUpdate[]> {
    const list = opts.undo ? inverseLibraryUpdates(updates) : updates;
    if (!list.length) return updates;
    let wrote = false;
    const out: LibraryUpdate[] = [];
    for (const u of list) {
      const created: string[] = [];
      for (const op of libraryPatchOps([u])) {
        await settle(latestDoc.current ?? undefined);
        let res = await patchApi<MemoryReply>("/api/tutor/memory", op);
        if (!res.data) {
          await settle(latestDoc.current ?? undefined);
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
    if (wrote) window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
    return out;
  }

  function queueLibrary(job: () => Promise<void>) {
    libraryQueue.current = libraryQueue.current.then(job).catch((e) => console.warn("Recording a resume change in About Me failed:", e));
  }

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
    const placed = updates.find((u): u is Extract<LibraryUpdate, { op: "experience.toResume" }> => u.op === "experience.toResume");
    return { ok: true, note, undo: () => undoStructural(id), entry_id: placed?.entry_id };
  }

  function undoStructural(id: number) {
    const entry = structHistory.current.find((e) => e.id === id);
    const r = reduceHistory(structHistory.current, { kind: "undo", id });
    setStructural(null);
    if (!entry || !r.sends.length) return;
    structHistory.current = r.stack;
    commitResume(entry.payload.previous, { keepRedo: true });
    for (const s of r.sends) sendStructural(s);
  }

  function undoLastApply() {
    const a = applied;
    setApplied(null);
    const cur = latestDoc.current;
    if (!a || !cur) return;
    const back = undoApplied(cur, a.change);
    if (back) commitResume(back);
  }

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

  const onMaterialChange = (change: MaterialChange) => {
    void postReact({ entry_id: change.entry_id, bullets: change.bullets }).then((res) => {
      if (res?.message) {
        nudgeSeq.current += 1;
        setNudge({ key: nudgeSeq.current, message: res.message });
      }
    });
  };
  const editWatch = useEditWatcher(resume, onMaterialChange);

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
    flushSave: () => settle(latestDoc.current ?? undefined),
  };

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

  useEffect(() => {
    if (!applied) return;
    const t = setTimeout(() => setApplied(null), 6000);
    return () => clearTimeout(t);
  }, [applied]);

  useEffect(() => {
    if (!structural) return;
    const t = setTimeout(() => setStructural(null), 6000);
    return () => clearTimeout(t);
  }, [structural]);

  useEffect(() => {
    void fetchLibrary().then((ctx) => {
      if (ctx) library.current = ctx;
    });
  }, []);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ""), () => {});
  }, [supabase]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const reviewBefore = review?.before ?? null;
  useEffect(() => {
    if (!reviewBefore) return;
    const t = setTimeout(() => setReview(null), 8000);
    return () => clearTimeout(t);
  }, [reviewBefore]);

  const save = useCallback(
    async (r: Resume) => {
      if (!id || !base.current || conflictRef.current) return;
      if (!sameJson(r, base.current.content)) {
        const out = await saveMasterDocument(supabase, id, r, base.current);
        if (out.kind === "conflict") {
          setConflict({ server: out.server, serverUpdatedAt: out.serverUpdatedAt, conflicts: out.conflicts, replaced: out.replaced });
          return;
        }
        base.current = { content: out.content, updatedAt: out.updatedAt };
        if (out.merged) {
          setResume((cur) => (!cur ? cur : cur === r ? out.content : mergeResumes(r, cur, out.content).merged));
          setNotice("Merged changes made on another device.");
        }
      }
      await mirrorRef.current(id, base.current.content);
    },
    [id, supabase],
  );
  const { status, retry, settle } = useAutosaveWithRetry(resume, save);

  useEffect(() => {
    if (!conflict) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [conflict]);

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

  function keepMine() {
    const c = conflictRef.current;
    if (!c || !base.current || !resume) return;
    const merged = keepMineVersion(base.current.content, resume, c.server);
    base.current = { content: c.server, updatedAt: c.serverUpdatedAt };
    setConflict(null);
    setResume({ ...merged });
  }

  if (error && !resume) return <p className="text-bad">{error}</p>;
  if (!resume) return <EditorSkeleton kind="master" />;
  const outline = outlineFromDoc(resumeDoc(resume));
  const outlineCounts = {
    experienceCount: outline.sections.reduce((n, s) => n + s.items.length, 0),
    bulletCount: outline.sections.reduce((n, s) => n + s.items.reduce((k, it) => k + it.bullets.length, 0), 0),
  };

  const empty = isEmptyResume(resume);
  const takeImport = (r: Resume): Resume => {
    const next = mergeImport(latestDoc.current ?? resume, r);
    setResume(next);
    return next;
  };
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
    const before = latestDoc.current ?? current;
    const next = takeImport(data.resume);
    setReview({ fileName: "", before, addedFacts: [], rebuilt: true });
    linkImportFacts(next, (added) => addReviewFacts(before, added));
  };
  const undoReview = () => {
    if (!review) return;
    setResume(review.before);
    if (!review.rebuilt) setJustImported(false);
    if (review.addedFacts.length) void facts.remove(review.addedFacts.map((f) => f.id));
    setReview(null);
  };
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

  const errorText = error || actions.error;
  const errorToast = !!errorText && errorText !== dismissedError;

  const topBar = (
    <DocToolbar>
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
  const openInTutor: AboutMeProps["onOpenInTutor"] = (target) => {
    requestSeq.current += 1;
    setTutorRequest({ key: requestSeq.current, ...openInTutorRequest(target) });
    pickTutorTab("tutor");
    setSheet((s) => (s === "peek" ? "half" : s));
  };

  return (
    <div className="flex flex-col min-h-[calc(100dvh-7rem)] sm:min-h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-0">
      {empty ? (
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

          <TutorSheet snap={sheet} onSnap={setSheet} tab={tutorTab} onTab={pickTutorTab} latestLine={latestLine}>
            <div className="hidden app-bar shrink-0 items-stretch border-b border-border pl-6 pr-1.5 lg:flex">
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
      {conflict ? (
        <ConflictBanner conflict={conflict} busy={resolving} onReload={reloadTheirs} onKeepMine={keepMine} />
      ) : (
        <SaveErrorToast status={status} onRetry={retry} />
      )}
    </div>
  );
}
