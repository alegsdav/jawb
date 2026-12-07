"use client";

import { DownloadIcon } from "@/components/icons";
import { LoadingState } from "@/components/ui/loading-state";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  bulletTextMap, emptyResume, isEmptyResume, normalizeResume, resumeDoc, resumeTextFields, resumeToPlainText, uid, withDoc,
} from "@/lib/resume";
import { PAGE_DEFAULTS } from "@/lib/doc/types";
import type { Job, JobStatus, Resume } from "@/lib/types";
import { emptyResearch, type JobResearch } from "@/lib/research";
import { friendlyError, getApi, postApi } from "@/lib/api";
import { countPlaceholders, plural } from "@/lib/facts";
import { snapshotPatch } from "@/lib/outcomes";
import { applyStatusChange } from "@/lib/status";
import type { PreApplyIssue } from "@/lib/preApplyCheck";
import { isMissingRelation, isUniqueViolation, MIGRATION_HINT, OPTIONAL_JOB_COLUMNS } from "@/lib/db";
import { isMatchMap, matchFeedback, rewriteNote } from "@/lib/posting/highlights";
import type { PostingBreakdown } from "@/lib/posting/breakdown";
import type { MatchMap } from "@/lib/posting/match";
import { coverageSummary } from "@/lib/posting/coverage";
import { sameJson, updateMaster, type MergeConflict } from "@/lib/master";
import { unlinkResumeFacts } from "@/lib/factStore";
import { useFacts } from "@/lib/useFacts";
import {
  addAllFromMaster, addFromMaster, applyPull, cloneForJob, compareMap, dismissAdditions, ensureBaseline, planPull,
  resolveRemoval, stripBaseline, withBaseline, type PullAddition, type PullRemoval,
} from "@/lib/tailor";
import {
  applySaveAsMaster, baselineAfterMasterSave, carryDrafts, freezesSnapshot, isApplied, jobFromRow, jobPatch, mergeTailored,
  masterReplacedSince, planSaveAsMaster, planTailoredRefresh, readJob, rebaseJob, saveTailoredDocument, statusConflictOutcome, tailoredFromRow,
  writeJobIfUnchanged, type SaveAsMasterPlan,
} from "@/lib/jobSync";
import { ResumeDocument } from "@/components/ResumeDocument";
import { EMPTY_FORMAT_STATE, NOOP_COMMANDS, type DocCommands, type DocSelection, type FormatState } from "@/components/editorTypes";
import { FormatMenu } from "@/components/FormatMenus";
import { JobBrief, PrepStatus, type Prep } from "@/components/job/JobBrief";
import { KeywordChips } from "@/components/job/KeywordChips";
import { keywordStatus } from "@/lib/keywordStatus";
import { KeywordButton } from "@/components/job/KeywordButton";
import { AppliedNotice } from "@/components/job/AppliedNotice";
import { jobName } from "@/lib/jobLabel";
import { JobNameField } from "@/components/job/JobNameField";
import { CoverLetterTab, PostingTab } from "@/components/job/JobTabs";
import type { SimilarLetter } from "@/lib/letterSimilarity";
import { StatusSelect } from "@/components/StatusSelect";
import {
  countWords, IconButton, MenuBar, MenuBarMenu,
  StatusBar, Toggle, ToolbarSep, useEditorShortcuts, useZoom,
} from "@/components/DocToolbar";
import { EditorCanvas } from "@/components/ZoomFrame";
import { BlankDocument, EditorSkeleton, PANEL_TABS, StatusBarFrame } from "@/components/EditorSkeleton";
import { ResumeWorkspace } from "@/components/ResumeWorkspace";
import { type SheetSnap } from "@/components/tutor/TutorSheet";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import { OrbDocument } from "@/components/ui/liquid-orb";
import { TabChips } from "@/components/ui/tab-chips";
import { FormatToolbar } from "@/components/FormatToolbar";
import { MenuItem, MenuSeparator } from "@/components/Menu";
import { PageSetupDialog } from "@/components/PageSetupDialog";
import { PreApplyDialog } from "@/components/job/PreApplyDialog";
import { SubmittedView } from "@/components/SubmittedView";
import { PullBanner, SaveAsMasterDialog, TailoredConflictBanner } from "@/components/PullBanner";
import { FlashToast } from "@/components/FlashToast";
import { confirmPlaceholders, downloadResumePdf, resumeTexts } from "@/components/pdfDownload";
import { downloadCoverLetter, type CoverLetterKind } from "@/components/coverLetterDownload";
import { resumeFileBase } from "@/lib/fileName";
import { SaveErrorToast, useAutosaveWithRetry, worstStatus } from "@/lib/useAutosave";
import { ANALYZING_MAX_MS, claimAnalysis, failAnalysis, finishAnalysis, runState } from "@/lib/analysisRun";
import { clearOrbClock, ORB_CLOCK_FRESH_MS, orbClockStart } from "@/lib/orbFill";
import type { Memory } from "@/lib/tutor/types";
import { applyPreparedEdit, GONE_BULLET, GONE_ENTRY, prepareEdit } from "@/lib/tutor/docBridge";
import { applyDocOp, structuralNote, type DocOpContext } from "@/lib/tutor/docOps";
import { applyJobAction, JobOpError, jobActionNote } from "@/lib/tutor/jobOps";
import { jobPlan } from "@/lib/tutor/jobPlan";
import type { AboutMeProps, DocBridge, TutorRequest } from "@/components/tutor/contracts";
import { TutorPane } from "@/components/tutor/TutorPane";
import { AboutMe } from "@/components/tutor/AboutMe";
import { openInTutorRequest } from "@/lib/tutor/chips";
import { outlineFromDoc } from "@/lib/doc/outline";
import { MEMORY_CHANGED_EVENT } from "@/lib/tutor/aboutMeTree";
import { findParagraph, setParagraphText } from "@/lib/doc/model";

type Tab = "resume" | "tutor" | "job" | "cover" | "about";
type PanelTab = Exclude<Tab, "resume">;
const SHEET_TABS = PANEL_TABS.map(([id, label]) => ({ id, label }));
type Flash = { message: string; action?: { label: string; onClick: () => void } | null };
type Conflict = { server: Resume; serverUpdatedAt: string; conflicts: MergeConflict[] };

const REFRESH_GAP_MS = 1500;

const ANALYZING_POLL_MS = 4000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const LOCKED = { ok: false, error: "You've applied with this copy. Turn on “Keep editing” to change it." } as const;

type Selection = { bullet_id?: string; entry_id?: string } | null;

const looksLikeBreakdown = (v: unknown): v is PostingBreakdown =>
  typeof v === "object" && v !== null && Array.isArray((v as { requirements?: unknown }).requirements);

async function fetchLibrary(): Promise<DocOpContext | null> {
  const res = await getApi<Memory>("/api/tutor/memory");
  return res.data ? { experiences: res.data.experiences, savedBullets: res.data.saved_bullets, scope: "job" } : null;
}

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [job, setJobState] = useState<Job | null>(null);
  const [resume, setResume] = useState<Resume | null>(null);
  const [master, setMaster] = useState<Resume | null>(null);
  const [loadedTexts, setLoadedTexts] = useState<Map<string, string> | null>(null);
  const [matchMap, setMatchMap] = useState<MatchMap | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [needsMaster, setNeedsMaster] = useState(false);
  const [tab, setTab] = useState<Tab>("resume");
  const [sheet, setSheet] = useState<SheetSnap>("peek");
  const [latestLine, setLatestLine] = useState<string | null>(null);
  const [prep, setPrep] = useState<Prep>({ kind: "idle" });
  const [breakdown, setBreakdown] = useState<PostingBreakdown | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [focusMark, setFocusMark] = useState<Selection>(null);
  const [rewritten, setRewritten] = useState<Map<string, { text: string; note: string }>>(new Map());
  const libraryRef = useRef<DocOpContext | null>(null);
  const [writing, setWriting] = useState(false);
  const [coverError, setCoverError] = useState("");
  const [similarDraft, setSimilar] = useState<(SimilarLetter & { letter: string }) | null>(null);
  const [showFeedback, setShowFeedback] = useState(true);
  const [measure, setMeasure] = useState({ pages: 1, overflowLines: 0 });
  const [pagesMeasured, setPagesMeasured] = useState(false);
  const onMeasure = useCallback((m: { pages: number; overflowLines: number }) => {
    setMeasure(m);
    setPagesMeasured(true);
  }, []);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [commentEl, setCommentEl] = useState<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useZoom("doc");
  const { pending: addPending } = useAddJobFlow();
  useEditorShortcuts({ onPrint: () => window.print(), onSave: () => {} });
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [migrationHint, setMigrationHint] = useState(false);
  const [flash, setFlash] = useState<Flash>({ message: "" });
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [viewingSubmitted, setViewingSubmitted] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [letterBusy, setLetterBusy] = useState(false);
  const [letterError, setLetterError] = useState("");
  const letterFor = useRef(id);
  const [pageSetupOpen, setPageSetupOpen] = useState(false);
  const [drafts, setDraftsState] = useState<Record<string, string>>({});
  const [conflict, setConflictState] = useState<Conflict | null>(null);
  const [resolving, setResolving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [saveMaster, setSaveMaster] = useState<{ plan: SaveAsMasterPlan; copy: Resume } | null>(null);
  const [saveMasterBusy, setSaveMasterBusy] = useState(false);
  const [preApply, setPreApply] = useState<{ issues: PreApplyIssue[]; copy: Resume; resolve: (r: Resume | null) => void } | null>(null);
  const [reapply, setReapply] = useState(false);
  const facts = useFacts(supabase);
  const mirrorRef = useRef(facts.mirror);
  mirrorRef.current = facts.mirror;
  const [tutorRequest, setTutorRequest] = useState<TutorRequest | null>(null);
  const requestSeq = useRef(0);
  const commandsRef = useRef<DocCommands | null>(null);
  const [formatState, setFormatState] = useState<FormatState>(EMPTY_FORMAT_STATE);

  const autoRanFor = useRef<string | null>(null);
  const ownRun = useRef<string | null>(null);
  const [orbSince, setOrbSince] = useState<number | undefined>(undefined);
  const [orbStart, setOrbStart] = useState<number | undefined>(undefined);
  const [orbSeen, setOrbSeen] = useState(false);
  const [orbFilled, setOrbFilled] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jobRef = useRef<Job | null>(null);
  const lastSaved = useRef<Job | null>(null);
  const jobVersion = useRef("");
  const resumeBase = useRef<{ content: Resume; updatedAt: string } | null>(null);
  const docLatest = useRef<Resume | null>(null);
  docLatest.current = resume;
  const resumeIdRef = useRef<string | null>(null);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const conflictRef = useRef<Conflict | null>(null);
  const missingCols = useRef<Set<string>>(new Set());
  const hintShown = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const lastRefresh = useRef(0);

  const serial = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.current.catch(() => {}).then(fn);
    chain.current = run.catch(() => {});
    return run;
  }, []);

  const updateJob = useCallback((fn: (j: Job) => Job) => {
    const cur = jobRef.current;
    if (!cur) return;
    const next = fn(cur);
    if (next === cur) return;
    jobRef.current = next;
    setJobState(next);
  }, []);
  const setDrafts = useCallback((d: Record<string, string>) => {
    draftsRef.current = d;
    setDraftsState(d);
  }, []);
  const showDoc = useCallback(
    (r: Resume) => {
      docLatest.current = r;
      setResume(r);
    },
    [],
  );
  const setConflict = useCallback((c: Conflict | null) => {
    conflictRef.current = c;
    setConflictState(c);
  }, []);

  const fail = useCallback((e: unknown, fallback: string) => {
    console.warn(fallback, e);
    setError(friendlyError(e, fallback));
  }, []);

  const showFlash = useCallback((message: string, ms = 3500, action?: Flash["action"]) => {
    setError("");
    setFlash({ message, action });
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash({ message: "" }), ms);
  }, []);

  const showHint = useCallback(() => {
    if (hintShown.current) return;
    hintShown.current = true;
    setMigrationHint(true);
  }, []);

  useEffect(() => {
    docLatest.current = null;
    setResume(null);
    setMatchMap(null);
    setMapLoaded(false);
    setBreakdown(null);
    ownRun.current = null;
    setPrep({ kind: "idle" });
    setRewritten(new Map());
    setLetterError("");
    setLetterBusy(false);
    setSimilar(null);
    setTutorRequest(null);
    setLatestLine(null);
    setSheet("peek");
    letterFor.current = id;
  }, [id]);

  useEffect(() => {
    (async () => {
      const [{ data: j, error: e1 }, { data: r, error: eR }, { data: m, error: eM }] = await Promise.all([
        supabase.from("jobs").select("*").eq("id", id).maybeSingle(),
        supabase.from("resumes").select("id, content, updated_at").eq("job_id", id).maybeSingle(),
        supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
      ]);
      const loadFail = (e: unknown, fallback: string) => {
        setLoadFailed(true);
        fail(e, fallback);
      };
      if (e1 || eR || eM) return loadFail(e1 ?? eR ?? eM, "Couldn't load this job.");
      if (!j) return loadFail(null, "This job doesn't exist anymore. It may have been deleted.");
      const masterResume = m ? normalizeResume(m.content) : emptyResume();
      const masterEmpty = isEmptyResume(masterResume);
      const loaded = jobFromRow(j);
      for (const c of OPTIONAL_JOB_COLUMNS) if (!(c in j)) missingCols.current.add(c);
      lastSaved.current = loaded;
      jobVersion.current = loaded.updated_at;
      jobRef.current = loaded;
      setMaster(masterResume);
      setJobState(loaded);
      setDrafts(loaded.analysis?.answers ?? {});

      const open = async (row: { id: string; content: unknown; updated_at: string }) => {
        resumeIdRef.current = row.id;
        const stored = tailoredFromRow(row.content);
        resumeBase.current = { content: stored, updatedAt: row.updated_at };
        let start: Resume;
        let selfHeal = false;
        if (!isEmptyResume(stored)) {
          start = masterEmpty ? stored : ensureBaseline(stored, masterResume).resume;
        } else {
          if (masterEmpty) return setNeedsMaster(true);
          start = cloneForJob(masterResume);
          selfHeal = true;
        }
        setLoadedTexts(bulletTextMap(start));
        showDoc(start);
        if (start !== stored) {
          persistResume().catch((e) =>
            selfHeal ? loadFail(e, "Couldn't set up this job's tailored copy.") : console.warn("Couldn't store the baseline:", e),
          );
        }
      };

      if (r) return open(r);
      if (masterEmpty) return setNeedsMaster(true);
      const { data: created, error: e2 } = await supabase
        .from("resumes")
        .insert({ job_id: id, name: `${j.company} ${j.title}`.trim(), content: cloneForJob(masterResume) })
        .select("id, content, updated_at")
        .single();
      if (created && !e2) return open(created);
      if (!isUniqueViolation(e2)) return loadFail(e2, "Couldn't create this job's tailored copy.");
      const { data: again, error: e4 } = await supabase.from("resumes").select("id, content, updated_at").eq("job_id", id).single();
      if (e4 || !again) return loadFail(e4, "Couldn't load this job's tailored copy.");
      return open(again);
    })().catch((e) => {
      setLoadFailed(true);
      fail(e, "Couldn't load this job.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const applyServerJob = useCallback(
    (server: Job): boolean => {
      const base = lastSaved.current;
      const local = jobRef.current;
      if (!base || !local) return false;
      let next = rebaseJob(local, base, server);
      lastSaved.current = server;
      jobVersion.current = server.updated_at;
      if (!sameJson(local.analysis, next.analysis)) {
        const carried = carryDrafts(local.analysis, next.analysis, draftsRef.current);
        if (carried.analysis !== next.analysis) next = { ...next, analysis: carried.analysis };
        setDrafts(carried.drafts);
      }
      const visible = !sameJson({ ...local, updated_at: "" }, { ...next, updated_at: "" });
      updateJob(() => next);
      return visible;
    },
    [updateJob, setDrafts],
  );

  const persistJob = useCallback(
    () =>
      serial(async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          const cur = jobRef.current;
          const base = lastSaved.current;
          if (!cur || !base) return;
          const patch = jobPatch(base, cur);
          if (!Object.keys(patch).length) return;
          const out = await writeJobIfUnchanged(supabase, id, patch, jobVersion.current, missingCols.current);
          if (out.droppedColumns) showHint();
          if (out.kind === "saved") {
            jobVersion.current = out.updatedAt;
            lastSaved.current = { ...base, ...patch };
            return;
          }
          const server = await readJob(supabase, id);
          if (!server) throw new Error("This job was deleted on another device.");
          applyServerJob(server);
        }
        throw new Error("This job kept changing on another device while saving. We'll keep retrying.");
      }),
    [serial, supabase, id, showHint, applyServerJob],
  );
  const saveJob = useCallback(() => persistJob(), [persistJob]);
  const jobSave = useAutosaveWithRetry(job, saveJob, 500);

  const persistResume = useCallback(
    () =>
      serial(async () => {
        const rid = resumeIdRef.current;
        const base = resumeBase.current;
        const local = docLatest.current;
        if (!rid || !base || !local || conflictRef.current) return;
        if (!sameJson(local, base.content)) {
          const out = await saveTailoredDocument(supabase, rid, local, base);
          if (out.kind === "conflict") {
            setConflict({ server: out.server, serverUpdatedAt: out.serverUpdatedAt, conflicts: out.conflicts });
            return;
          }
          resumeBase.current = { content: out.content, updatedAt: out.updatedAt };
          if (out.merged) {
            const cur = docLatest.current ?? local;
            showDoc(cur === local ? out.content : mergeTailored(local, cur, out.content).merged);
            showFlash("Merged changes from another device.", 5000);
          }
        }
        await mirrorRef.current(rid, (resumeBase.current ?? base).content);
      }),
    [serial, supabase, setConflict, showDoc, showFlash],
  );
  const saveResume = useCallback(() => persistResume(), [persistResume]);
  const resumeSave = useAutosaveWithRetry(resume, saveResume);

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
    const c = conflictRef.current;
    const rid = resumeIdRef.current;
    if (!c || !rid) return;
    setResolving(true);
    try {
      await serial(async () => {
        let next = { content: c.server, updatedAt: c.serverUpdatedAt };
        const { data } = await supabase.from("resumes").select("content, updated_at").eq("id", rid).maybeSingle();
        if (data) next = { content: tailoredFromRow(data.content), updatedAt: (data as { updated_at: string }).updated_at };
        resumeBase.current = next;
        setConflict(null);
        showDoc(next.content);
      });
      showFlash("Loaded the version saved on your other device.");
    } finally {
      setResolving(false);
    }
  }

  function keepMine() {
    const c = conflictRef.current;
    const base = resumeBase.current;
    const local = docLatest.current;
    if (!c || !base || !local) return;
    const { merged } = mergeTailored(base.content, local, c.server);
    resumeBase.current = { content: c.server, updatedAt: c.serverUpdatedAt };
    setConflict(null);
    showDoc({ ...merged });
  }

  const saveState = conflict ? "error" : worstStatus(jobSave.status, resumeSave.status);
  const { retry: retryJob } = jobSave;
  const { retry: retryResume } = resumeSave;
  const retrySaves = useCallback(() => {
    retryJob();
    retryResume();
  }, [retryJob, retryResume]);

  const refresh = useCallback(async () => {
    if (!lastSaved.current || !jobRef.current) return;
    const now = Date.now();
    if (now - lastRefresh.current < REFRESH_GAP_MS) return;
    lastRefresh.current = now;
    const base = resumeBase.current;
    const dirty =
      Object.keys(jobPatch(lastSaved.current, jobRef.current)).length > 0 ||
      (!!base && !!docLatest.current && !sameJson(docLatest.current, base.content));
    if (dirty) {
      retryJob();
      retryResume();
      await new Promise((r) => setTimeout(r, 0));
    }
    try {
      const changed = await serial(async () => {
        const rid = resumeIdRef.current;
        const [server, row, m] = await Promise.all([
          readJob(supabase, id),
          rid ? supabase.from("resumes").select("content, updated_at").eq("id", rid).maybeSingle() : Promise.resolve(null),
          supabase.from("resumes").select("content").eq("is_master", true).maybeSingle(),
        ]);
        let visible = false;
        if (!server) {
          setError("This job was deleted on another device.");
          return false;
        }
        if (server.updated_at !== jobVersion.current) visible = applyServerJob(server) || visible;
        const rb = resumeBase.current;
        const local = docLatest.current;
        if (row?.data && rb && local && !conflictRef.current) {
          const s = row.data as { content: unknown; updated_at: string };
          const server2 = tailoredFromRow(s.content);
          const plan = planTailoredRefresh(rb, local, { content: server2, updatedAt: s.updated_at });
          if (plan.kind === "replace") {
            resumeBase.current = { content: server2, updatedAt: s.updated_at };
            showDoc(plan.content);
            visible = true;
          } else if (plan.kind === "merge") {
            resumeBase.current = { content: server2, updatedAt: s.updated_at };
            showDoc(plan.content);
            visible = true;
          } else if (plan.kind === "conflict") {
            setConflict({ server: server2, serverUpdatedAt: s.updated_at, conflicts: plan.conflicts });
          } else if (s.updated_at !== rb.updatedAt) {
            resumeBase.current = { content: rb.content, updatedAt: s.updated_at };
          }
        }
        if (m.data) {
          const fresh = normalizeResume(m.data.content);
          setMaster((cur) => (cur && sameJson(cur, fresh) ? cur : fresh));
        }
        return visible;
      });
      if (changed) showFlash("Updated with changes from your other device.");
    } catch (e) {
      console.warn("Refreshing the job failed:", e);
    }
  }, [serial, supabase, id, applyServerJob, showDoc, setConflict, showFlash, retryJob, retryResume]);

  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    const onFocus = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    const onRenamed = (e: Event) => {
      if ((e as CustomEvent<{ id: string }>).detail?.id !== id) return;
      serial(async () => {
        const server = await readJob(supabase, id);
        if (server) applyServerJob(server);
      }).catch((err) => console.warn("Showing the renamed job failed:", err));
    };
    window.addEventListener("jawb:job-renamed", onRenamed);
    return () => window.removeEventListener("jawb:job-renamed", onRenamed);
  }, [serial, supabase, id, applyServerJob]);

  const tabTitle = job ? `${jobName(job)} · Jawb` : null;
  useEffect(() => {
    if (tabTitle) document.title = tabTitle;
  }, [tabTitle]);

  const applied = !!job && isApplied(job);
  const [appliedSeen, setAppliedSeen] = useState(applied);
  if (applied !== appliedSeen) {
    setAppliedSeen(applied);
    setReapply(false);
  }
  const quiet = applied && !reapply;
  const running = prep.kind === "running";
  const matchFor = useRef(id);
  matchFor.current = id;
  const reloadMatchMap = useCallback(async () => {
    const { data, error } = await supabase.from("job_tailoring").select("match_map, posting_breakdown").eq("job_id", id).maybeSingle();
    if (matchFor.current !== id) return;
    if (error && !isMissingRelation(error)) console.warn("Couldn't load the match map:", error);
    const row = data as { match_map: unknown; posting_breakdown: unknown } | null;
    const map = !error && isMatchMap(row?.match_map) ? row.match_map : null;
    setMatchMap((cur) => cur ?? map);
    if (map && looksLikeBreakdown(row?.posting_breakdown)) {
      const stored = row.posting_breakdown;
      setBreakdown((cur) => cur ?? stored);
    }
    setMapLoaded(true);
  }, [supabase, id]);
  useEffect(() => {
    void reloadMatchMap();
  }, [reloadMatchMap]);
  const feedback = useMemo(
    () => (matchMap && resume ? matchFeedback(matchMap, resume, loadedTexts, rewritten) : {}),
    [matchMap, resume, loadedTexts, rewritten],
  );
  const plan = useMemo(
    () => (matchMap ? jobPlan({ breakdown, match: matchMap }, resume ? new Set(bulletTextMap(resume).keys()) : undefined) : undefined),
    [breakdown, matchMap, resume],
  );
  const coverage = useMemo(() => coverageSummary(breakdown, matchMap), [breakdown, matchMap]);
  const baseline = resume?.baseline;
  const compareTo = useMemo(() => compareMap(baseline, master), [baseline, master]);
  const pull = useMemo(() => planPull(resume, master), [resume, master]);
  const replaced = useMemo(() => !!resume && !!master && masterReplacedSince(resume, master), [resume, master]);
  const placeholderCount = useMemo(() => (resume ? countPlaceholders(resumeTexts(resume)) : 0), [resume]);
  const deferredResume = useDeferredValue(resume);
  const liveFields = useMemo(() => (deferredResume ? resumeTextFields(deferredResume) : []), [deferredResume]);
  const keywordItems = useMemo(() => keywordStatus(breakdown?.screening_terms ?? [], liveFields), [breakdown, liveFields]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runPrep = useCallback(
    async (retry: boolean) => {
      if (!resume) return;
      const forId = id;
      const live = () => mounted.current && matchFor.current === forId;
      setPrep({ kind: "running" });
      let runId: string | null = null;
      for (;;) {
        const claim = await claimAnalysis(supabase, forId, ownRun.current, retry);
        if (!live()) return;
        if (claim.kind === "failed") return setPrep({ kind: "failed", error: claim.error ?? "The last check didn't finish. Try again." });
        if (claim.kind === "busy") {
          setOrbSince(claim.since);
          let since = claim.since;
          let ended: Awaited<ReturnType<typeof runState>> = { kind: "unknown" };
          while (Date.now() - since < ANALYZING_MAX_MS) {
            await sleep(ANALYZING_POLL_MS);
            if (!live()) return;
            ended = await runState(supabase, forId);
            if (!live()) return;
            if (ended.kind === "running") since = ended.since;
            else if (ended.kind !== "unknown") break;
          }
          if (ended.kind === "failed" && !retry) {
            return setPrep({ kind: "failed", error: ended.error ?? "The last check didn't finish. Try again." });
          }
          continue;
        }
        runId = claim.kind === "claimed" ? claim.runId : null;
        break;
      }
      ownRun.current = runId;
      await persistResume().catch(() => {});
      const { data, error } = await postApi<{ breakdown: PostingBreakdown; match_map: MatchMap }>(`/api/jobs/${forId}/prep`, {});
      if (error || !data?.breakdown || !data.match_map) {
        const message = error ?? "Couldn't get this job ready. Try again.";
        if (runId) void failAnalysis(supabase, forId, runId, message);
        if (live()) setPrep({ kind: "failed", error: message });
        return;
      }
      if (runId) {
        if (ownRun.current === runId) ownRun.current = null;
        void finishAnalysis(supabase, forId, runId);
      }
      if (!live()) return;
      setBreakdown(data.breakdown);
      setMatchMap(data.match_map);
      setPrep({ kind: "ready" });
      setError("");
    },
    [resume, persistResume, id, supabase],
  );

  useEffect(() => {
    if (autoRanFor.current === id || !job || job.id !== id || !resume || quiet) return;
    autoRanFor.current = id;
    if (!job.description.trim() || isEmptyResume(resume)) return;
    void runPrep(false);
  }, [id, job, resume, quiet, runPrep]);

  useEffect(() => {
    const load = () =>
      void fetchLibrary().then((fresh) => {
        if (fresh) libraryRef.current = fresh;
      });
    load();
    window.addEventListener(MEMORY_CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      window.removeEventListener(MEMORY_CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);

  useEffect(() => {
    if (orbSeen && prep.kind === "failed") clearOrbClock(id);
  }, [orbSeen, prep.kind, id]);

  function selectTab(t: Tab) {
    setTab(t);
    setError("");
    if (t !== "resume") setSheet((s) => (s === "peek" ? "half" : s));
  }

  const openInTutor: AboutMeProps["onOpenInTutor"] = (target) => {
    if (plan) {
      requestSeq.current += 1;
      setTutorRequest({ key: requestSeq.current, ...openInTutorRequest(target) });
    }
    selectTab("tutor");
  };

  const onMemoryCommitted = () => {
    void facts.reload();
    void fetchLibrary().then((fresh) => {
      if (fresh) libraryRef.current = fresh;
    });
  };

  const patch = (p: Partial<Job>) => updateJob((j) => ({ ...j, ...p }));

  const renameDraft = (name: string | null) => {
    patch({ name });
    window.dispatchEvent(new CustomEvent("jawb:job-name-draft", { detail: { id, name } }));
  };
  const renameDone = () => {
    const done = () => window.dispatchEvent(new CustomEvent("jawb:job-name-draft", { detail: { id, done: true } }));
    void persistJob().then(done, done);
  };

  async function pullResearch(): Promise<string> {
    const started = id;
    try {
      await persistJob();
    } catch (e) {
      return friendlyError(e, "Couldn't save your research. Try again.");
    }
    const { data, error } = await postApi<{ research: JobResearch }>(`/api/jobs/${started}/research`, {});
    if (letterFor.current !== started) return "";
    if (error || !data?.research) return error ?? "Couldn't pull out their language. Try again in a minute.";
    const server = await serial(async () => {
      const fresh = await readJob(supabase, started);
      if (fresh && letterFor.current === started) applyServerJob(fresh);
      return fresh;
    }).catch(() => null);
    if (letterFor.current !== started) return "";
    if (!server) {
      const { phrases, values, extracted_at } = data.research;
      updateJob((j) => ({ ...j, research: { ...emptyResearch(), ...(j.research ?? {}), phrases, values, extracted_at } }));
    }
    return "";
  }

  async function writeCoverLetter(distinctFrom?: string) {
    if (!distinctFrom && job?.cover_letter && !confirm("Replace the current cover letter?")) return;
    const started = id;
    setWriting(true);
    setCoverError("");
    setSimilar(null);
    await Promise.all([persistResume().catch(() => {}), persistJob().catch(() => {})]);
    const { data, error } = await postApi<{ cover_letter: string; similar: SimilarLetter | null }>("/api/cover-letter", {
      jobId: id,
      ...(distinctFrom ? { distinctFrom } : {}),
    });
    setWriting(false);
    if (letterFor.current !== started) return;
    if (error || typeof data?.cover_letter !== "string") return setCoverError(error ?? "The letter didn't come back. Try again.");
    patch({ cover_letter: data.cover_letter });
    setSimilar(data.similar ? { ...data.similar, letter: data.cover_letter } : null);
    setError("");
  }

  const onSelection = useCallback((sel: DocSelection | null) => {
    if (!sel || sel.kind === "section") return;
    setSelection(sel.kind === "bullet" ? { bullet_id: sel.bulletId } : { entry_id: sel.entryId });
    setTab((cur) => (cur === "resume" ? cur : "tutor"));
  }, []);

  async function downloadPdf() {
    if (!resume || !job) return;
    setPdfBusy(true);
    try {
      if (await downloadResumePdf(stripBaseline(resume), resumeFileBase({ name: resume.header.name, label: job.company || job.title, date: new Date() }))) setError("");
    } catch (e) {
      fail(e, "Couldn't build the PDF. Try again.");
    } finally {
      setPdfBusy(false);
    }
  }

  async function downloadLetter(kind: CoverLetterKind) {
    if (!job) return;
    const started = id;
    setLetterBusy(true);
    setLetterError("");
    try {
      await downloadCoverLetter(kind, { text: job.cover_letter, resume: resume ? stripBaseline(resume) : null, job });
    } catch {
      if (letterFor.current === started) setLetterError("Couldn't build the file. Try again.");
    } finally {
      if (letterFor.current === started) setLetterBusy(false);
    }
  }

  function copy(text: string, done: string) {
    navigator.clipboard.writeText(text).then(
      () => showFlash(done),
      (e) => fail(e, "Couldn't copy to the clipboard. Try again."),
    );
  }

  function copyText() {
    if (!resume || !confirmPlaceholders(placeholderCount, "This tailored copy", "Copy")) return;
    copy(resumeToPlainText(resume), "Copied as text");
  }

  function copyCoverLetter() {
    if (!job || !confirmPlaceholders(countPlaceholders([job.cover_letter]), "This cover letter", "Copy")) return;
    copy(job.cover_letter, "Cover letter copied as text");
  }

  function pullFromMaster() {
    if (!resume || !master) return;
    const r = applyPull(resume, master);
    setResume(r.resume);
    const what = r.bullets ? plural(r.bullets, "line") : "";
    const kept = r.skipped ? " Kept what you edited in this tailored copy." : "";
    showFlash(`Updated ${what || "nothing"} from your master resume (Undo to go back).${kept}`, 7000);
  }

  function addOne(a: PullAddition) {
    if (!resume || !master) return;
    setResume(addFromMaster(resume, master, a));
    showFlash(`Added the new ${a.kind === "item" ? "entry" : a.kind} from your master resume (Undo to go back)`);
  }

  function addAll() {
    if (!resume || !master) return;
    const n = pull.additions.length;
    setResume(addAllFromMaster(resume, master));
    showFlash(`Added ${n} new item${n === 1 ? "" : "s"} from your master resume (Undo to go back)`);
  }

  function leaveOut() {
    if (!resume || !master) return;
    setResume(dismissAdditions(resume, master, pull.additions));
    showFlash("Left the new master content out of this tailored copy");
  }

  function onRemoval(r: PullRemoval, choice: "remove" | "keep") {
    if (!resume || !master) return;
    setResume(resolveRemoval(resume, master, r, choice));
    showFlash(choice === "remove" ? "Removed here too (Undo to go back)" : "Kept in this tailored copy");
  }

  async function resetToMaster() {
    if (applied || running) return;
    if (conflictRef.current) return setError("Resolve the save conflict above before resetting to your master resume.");
    if (!confirm(
      "Replace this job's resume with your current master resume (all its text and formatting)? " +
      "Edits you made for this job are replaced. Then the fit check runs again for this job.",
    )) return;
    const { data: m, error } = await supabase.from("resumes").select("content").eq("is_master", true).maybeSingle();
    if (error) return fail(error, "Couldn't load your master resume. Try again.");
    const fresh = m ? normalizeResume(m.content) : emptyResume();
    if (isEmptyResume(fresh)) return setError("Your master resume is empty. Import it on the Master resume page first.");
    setMaster(fresh);
    showDoc(cloneForJob(fresh));
    try {
      await persistResume();
    } catch (e) {
      return fail(e, "Couldn't save the reset resume. Check your connection, then try again.");
    }
    if (conflictRef.current) return;
    showFlash("Reset to your master resume. Checking the fit again…", 5000);
    await runPrep(true);
  }

  async function makeMaster() {
    const copyNow = docLatest.current;
    if (!copyNow) return;
    if (!confirmPlaceholders(countPlaceholders(resumeTexts(copyNow)), "This tailored copy", "Save it as your master resume")) return;
    const { data: m, error } = await supabase.from("resumes").select("content").eq("is_master", true).maybeSingle();
    if (error) return fail(error, "Couldn't load your master resume. Try again.");
    if (!m) return setError("No master resume yet. Open Master resume and import yours first.");
    const current = normalizeResume(m.content);
    setMaster(current);
    setSaveMaster({ plan: planSaveAsMaster(copyNow, current), copy: copyNow });
  }

  async function confirmSaveMaster(remove: Set<string>) {
    const pendingSave = saveMaster;
    if (!pendingSave) return;
    setSaveMasterBusy(true);
    try {
      const { copy: copyThen } = pendingSave;
      const res = await updateMaster(supabase, (current) => applySaveAsMaster(copyThen, current, remove));
      if (!res.ok) return fail(res.error, "Couldn't update your master resume. Try again.");
      setMaster(res.content);
      const cur = docLatest.current ?? copyThen;
      const copyNow = { ...cur, baseline: copyThen.baseline, baselineFormats: copyThen.baselineFormats };
      showDoc(withBaseline(copyNow, res.content, baselineAfterMasterSave(copyThen, res.content)));
      setSaveMaster(null);
      const removed = [...remove].filter((rid) => pendingSave.plan.removals.some((r) => r.id === rid)).length;
      showFlash(
        removed ? `Master resume updated. Removed ${plural(removed, "item")} you left out here.` : "Master resume updated. Nothing was removed from it.",
        6000,
      );
    } finally {
      setSaveMasterBusy(false);
    }
  }

  async function changeStatus(next: JobStatus) {
    if (!jobRef.current || statusBusy) return;
    setStatusBusy(true);
    try {
      await serial(async () => {
        let reviewedCopy: Resume | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const fresh = await readJob(supabase, id);
          if (!fresh) return setError("This job was deleted on another device.");
          applyServerJob(fresh);
          const p = await applyStatusChange({
            job: fresh,
            next,
            sentResume: docLatest.current,
            master,
            confirm: async (message) => window.confirm(message),
            review: async (issues, sent) => {
              if (reviewedCopy) return reviewedCopy;
              const reviewed = await new Promise<Resume | null>((resolve) => setPreApply({ issues, copy: sent, resolve }));
              if (reviewed && docLatest.current && !sameJson(reviewed, docLatest.current)) showDoc(reviewed);
              reviewedCopy = reviewed;
              return reviewed;
            },
          });
          if (!p) return;
          const snap = freezesSnapshot(p);
          const out = await writeJobIfUnchanged(supabase, id, p, fresh.updated_at, missingCols.current, { requireNoSnapshot: snap });
          if (out.droppedColumns) showHint();
          if (out.kind === "saved") {
            jobVersion.current = out.updatedAt;
            lastSaved.current = { ...(lastSaved.current ?? fresh), ...p };
            updateJob((j) => ({ ...j, ...p }));
            setError("");
            return;
          }
          const again = await readJob(supabase, id);
          const outcome = statusConflictOutcome(p, again);
          if (!again || outcome === "gone") return setError("This job was deleted on another device.");
          applyServerJob(again);
          if (outcome === "already-applied") {
            showFlash("Already marked as applied on another device. Kept the copy of what you sent from there.", 8000);
            return;
          }
        }
        setError("This job kept changing on another device. Try the status again.");
      });
    } catch (e) {
      fail(e, "Couldn't change the status. Check your connection and try again.");
    } finally {
      setStatusBusy(false);
    }
  }

  function replaceSnapshot() {
    if (!resume) return;
    if (!confirm("Replace the saved copy of what you sent with this job's current tailored copy? Only do this if you sent the updated version.")) return;
    if (!confirmPlaceholders(placeholderCount, "Your tailored copy", "Replace")) return;
    patch(snapshotPatch(stripBaseline(resume), master));
    showFlash("Saved copy of what you sent updated");
  }

  async function deleteJob() {
    if (!confirm("Delete this job and its tailored copy?")) return;
    if (resumeIdRef.current) await unlinkResumeFacts(supabase, resumeIdRef.current);
    const { error } = await supabase.from("jobs").delete().eq("id", id);
    if (error) return fail(error, "Couldn't delete this job. Try again.");
    router.push("/");
  }

  if (loadFailed && !job) {
    return (
      <div role="alert" className="rounded-lg border border-border p-6 space-y-3 max-w-lg">
        <p className="text-bad">{error || "Couldn't load this job."}</p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary min-h-10 sm:min-h-0" onClick={() => window.location.reload()}>Try again</button>
          <Link href="/" className="btn min-h-10 sm:min-h-0">Back to jobs</Link>
        </div>
      </div>
    );
  }
  if (!job || job.id !== id) {
    return <EditorSkeleton kind="job" orb={addPending?.status === "named" && addPending.id === id} orbStartedAt={orbClockStart(id)} />;
  }
  const showHighlights = showFeedback && !quiet;
  const statusQuiet = <StatusSelect value={job.status} onChange={changeStatus} />;
  const firstRun = prep.kind === "running" && mapLoaded && !matchMap;
  if (firstRun && !orbSeen) {
    setOrbSeen(true);
    setOrbStart(orbClockStart(id, ORB_CLOCK_FRESH_MS));
  }
  const orbDone = orbSeen && !firstRun && prep.kind === "ready" && !orbFilled;
  const showOrb = firstRun || orbDone;
  const docBar = !!resume && !needsMaster && !showOrb;
  const panelTab: PanelTab = tab === "resume" ? "tutor" : tab;
  const quietText = "whitespace-nowrap rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg";
  const canCheck = !running && !quiet && !needsMaster && !!resume;

  const prepStatus = (
    <PrepStatus
      job={job}
      quiet={quiet}
      prep={prep}
      tutorReady={!!plan}
      disabledReason={needsMaster ? "Import your resume first, then the fit check runs automatically." : undefined}
      loadingResume={!needsMaster && !resume}
      onCheckAgain={() => void runPrep(true)}
      onOpenPosting={() => selectTab("job")}
    />
  );
  const brief = (
    <JobBrief
      job={job}
      quiet={quiet}
      coverage={coverage}
      keywords={keywordItems.length > 0 ? <KeywordChips items={keywordItems} /> : undefined}
    >
      {plan ? null : prepStatus}
    </JobBrief>
  );

  const notices = (
    <>
      {migrationHint && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-[13px]">
          <span className="flex-1 text-muted">
            {MIGRATION_HINT} Until then, some details (deadlines, the copy of what you sent, interview tracking) aren&apos;t
            saved.
          </span>
          <button type="button" className="px-1 text-muted hover:text-fg" aria-label="Dismiss" onClick={() => setMigrationHint(false)}>✕</button>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-bad/40 px-3 py-2 text-[13px]">
          <span className="flex-1 text-bad">{error}</span>
          <button type="button" className="px-1 text-muted hover:text-fg" aria-label="Dismiss" onClick={() => setError("")}>✕</button>
        </div>
      )}
      <AppliedNotice
        job={job}
        applied={applied}
        reapply={reapply}
        onReapply={setReapply}
        onViewSubmitted={() => setViewingSubmitted(true)}
      />
      {docBar && !quiet && (
        <PullBanner
          plan={pull}
          replaced={replaced}
          resetBusy={running}
          onPull={pullFromMaster}
          onAdd={addOne}
          onAddAll={addAll}
          onDismissAdditions={leaveOut}
          onRemoval={onRemoval}
          onReset={resetToMaster}
        />
      )}
    </>
  );

  const undoTo = (before: Resume, after: Resume): boolean => {
    if (!sameJson(docLatest.current, after)) {
      showFlash("That can't be undone now: the copy has changed since. Edit it by hand instead.", 5000);
      return false;
    }
    showDoc(before);
    return true;
  };

  const bridge: DocBridge = {
    selection,
    bulletText: (bid) => bulletTextMap(docLatest.current ?? emptyResume()).get(bid) ?? null,
    targetText: (t) =>
      t.bullet_id
        ? (bulletTextMap(docLatest.current ?? emptyResume()).get(t.bullet_id) ?? null)
        : t.entry_id
          ? (findParagraph(resumeDoc(docLatest.current ?? emptyResume()), t.entry_id)?.text ?? null)
          : null,
    applyEdit: (edit, opts) => {
      if (quiet) return LOCKED;
      const cur = docLatest.current;
      if (!cur) return { ok: false, error: "The resume isn't loaded yet." };
      const prepared = prepareEdit(cur, edit, opts.source, facts.facts);
      if (!prepared.ok) return prepared;
      const result = applyPreparedEdit(cur, prepared.edit, uid());
      if (!result) return { ok: false, error: prepared.edit.kind === "rewrite" ? GONE_BULLET : GONE_ENTRY };
      showDoc(result.resume);
      setReveal({ id: result.applied.bullet_id, n: Date.now() });
      return { ok: true };
    },
    focus: (target, mode = "mark") => {
      if (!target) {
        setSelection(null);
        setFocusMark(null);
      } else if (mode === "attach") setSelection(target);
      else setFocusMark(target);
    },
    pageCount: measure.pages,
    pagesMeasured,
    applyStructural: (action) => {
      const cur = docLatest.current;
      if (!cur) return { ok: false, error: "The resume isn't loaded yet." };
      if (quiet) return LOCKED;
      const ctx = libraryRef.current;
      if (!ctx) {
        void fetchLibrary().then((fresh) => {
          if (fresh) libraryRef.current = fresh;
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
      showDoc(result.resume);
      if (result.inserted[0]) setReveal({ id: result.inserted[0], n: Date.now() });
      return { ok: true, note, undo: () => undoTo(cur, result.resume) };
    },
    applyJob: (action) => {
      const cur = docLatest.current;
      if (!cur) return { ok: false, error: "The resume isn't loaded yet." };
      if (quiet) return LOCKED;
      let res: ReturnType<typeof applyJobAction>;
      try {
        res = applyJobAction(cur, action);
      } catch (e) {
        return { ok: false, error: e instanceof JobOpError ? e.message : "That edit doesn't fit this copy." };
      }
      const note = jobActionNote(action, cur);
      showDoc(res.resume);
      if (action.type === "swap_bullet") {
        const bid = action.bullet_id;
        setRewritten((m) => new Map(m).set(bid, { text: action.text, note: rewriteNote(action.requirement_ids, breakdown?.requirements ?? []) }));
        setReveal({ id: bid, n: Date.now() });
      } else if (res.inserted[0]) setReveal({ id: res.inserted[0], n: Date.now() });
      return {
        ok: true,
        note,
        undo: () => {
          if (!undoTo(cur, res.resume)) return false;
          if (action.type !== "swap_bullet") return true;
          setRewritten((m) => {
            const next = new Map(m);
            next.delete(action.bullet_id);
            return next;
          });
          return true;
        },
      };
    },
    setLineText: (paragraphId, text) => {
      const cur = docLatest.current;
      if (!cur || quiet) return false;
      const doc = resumeDoc(cur);
      if (!findParagraph(doc, paragraphId)) return false;
      showDoc(withDoc(cur, setParagraphText(doc, paragraphId, text)));
      return true;
    },
    onResumeIds: () => {
      const ids = new Set<string>();
      const cur = docLatest.current;
      if (!cur) return ids;
      for (const sec of outlineFromDoc(resumeDoc(cur)).sections) {
        for (const it of sec.items) {
          ids.add(it.id);
          for (const b of it.bullets) ids.add(b.id);
        }
      }
      return ids;
    },
    flushSave: () => persistResume(),
  };

  const tabList = (tabs: readonly (readonly [Tab, string])[], current: Tab, className: string) => (
    <TabChips
      ariaLabel="Job sections"
      className={className}
      tabClassName="-mb-px text-[13px]"
      active={current}
      onSelect={selectTab}
      tabs={tabs.map(([key, label]) => ({
        key,
        label,
        extra: key === "tutor" && prep.kind === "failed" && !quiet ? <span className="text-bad" aria-label="Analysis failed">!</span> : null,
      }))}
    />
  );

  const sheetHint = quiet
    ? "You've applied with this copy"
    : prep.kind === "running"
      ? "Checking your fit…"
      : prep.kind === "failed"
        ? "The fit check didn't finish"
        : needsMaster
          ? "Import your resume first"
          : plan
            ? "Ask about this job"
            : !resume
              ? "Loading your resume…"
              : !job.description.trim()
                ? "Paste the posting to start"
                : "Tap Start tailoring to begin";

  return (
    <div className="flex min-h-[calc(100dvh-7rem)] flex-col sm:min-h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-0">
      <ResumeWorkspace
        editorActive={tab === "resume"}
        title={job ? <JobNameField job={job} onName={renameDraft} onDone={renameDone} /> : null}
        menus={
          <MenuBar>
            <MenuBarMenu label="File">
              {!needsMaster && (
                <>
                  <MenuItem onSelect={downloadPdf} disabled={pdfBusy}>
                    {pdfBusy ? <LoadingState label="Building PDF" /> : "Download PDF"}
                  </MenuItem>
                  <MenuItem onSelect={copyText}>Copy as text</MenuItem>
                  <MenuItem onSelect={() => window.print()} shortcut="Ctrl+P">Print…</MenuItem>
                  <MenuItem onSelect={() => setPageSetupOpen(true)} disabled={!resume}>
                    Page setup…
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem onSelect={makeMaster}>
                    Save this tailored copy as my master resume…
                  </MenuItem>
                  <MenuItem
                    onSelect={resetToMaster}
                    disabled={applied || running}
                    hint={applied ? "Locked: this job is marked Applied" : undefined}
                    danger
                  >
                    Reset to master resume…
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem onSelect={() => void runPrep(true)} disabled={!canCheck}>
                    {running ? <LoadingState label="Checking" /> : "Check fit again"}
                  </MenuItem>
                </>
              )}
              <MenuItem onSelect={deleteJob} danger>
                Delete job…
              </MenuItem>
            </MenuBarMenu>
            {!needsMaster && <FormatMenu commandsRef={commandsRef} fmt={formatState} />}
          </MenuBar>
        }
        toolbarSlotRef={setSlot}
        toolbarSlotContent={!resume || showOrb ? <FormatToolbar fmt={EMPTY_FORMAT_STATE} commands={NOOP_COMMANDS} /> : null}
        toolbarMiddle={
          <>
            <ToolbarSep />
            {docBar && !quiet && <Toggle on={showFeedback} onChange={setShowFeedback} label="Highlights" />}
          </>
        }
        showToolbar={!needsMaster}
        toolbarEnd={
          <>
            {docBar && !quiet && prep.kind === "failed" && (
              <button type="button" className={`${quietText} text-bad lg:hidden`} onClick={() => selectTab("tutor")}>
                Analysis failed
              </button>
            )}
            <IconButton label={pdfBusy ? "Building PDF…" : "Download PDF"} onClick={downloadPdf} disabled={pdfBusy || !resume}>
              <DownloadIcon />
            </IconButton>
          </>
        }
        editor={needsMaster ? (
              <div className="mx-4 my-4 rounded-lg border border-border p-6 text-center space-y-3 sm:mx-8 sm:p-10 max-lg:mb-36">
                <h2 className="text-lg font-semibold">Import your resume first</h2>
                <p className="text-sm text-muted max-w-md mx-auto">
                  Each job gets its own tailored copy of your master resume. Your master resume is empty, so there&apos;s
                  nothing to tailor yet. Upload your resume PDF (or paste it), then come back to this job.
                </p>
                <Link href="/resume" className="btn btn-primary">Import your resume</Link>
              </div>
            ) : showOrb ? (
              <>
                <OrbDocument
                  className="pb-6 max-lg:pb-36"
                  startedAt={orbStart ?? orbSince}
                  done={orbDone}
                  onFilled={() => {
                    setOrbFilled(true);
                    clearOrbClock(id);
                  }}
                />
                <StatusBarFrame />
              </>
            ) : !resume ? (
              <>
                <BlankDocument zoom={zoom} className="min-w-0 flex-1 pb-6 max-lg:pb-36 lg:min-h-0 lg:overflow-auto quiet-scroll" />
                <StatusBarFrame />
              </>
            ) : (
              <>
                <EditorCanvas zoom={zoom} className="min-w-0 flex-1 pb-6 max-lg:pb-36 lg:min-h-0 lg:overflow-auto quiet-scroll">
                  <ResumeDocument
                    value={resume}
                    onChange={setResume}
                    feedback={quiet ? undefined : feedback}
                    showHighlights={showHighlights}
                    baseline={compareTo}
                    showChanges={showHighlights}
                    onMeasure={onMeasure}
                    actionsSlot={slot}
                    commentSlot={commentEl}
                    reveal={reveal}
                    quiet={quiet}
                    onSelectionChange={onSelection}
                    commandsRef={commandsRef}
                    onFormatStateChange={setFormatState}
                    focusId={focusMark?.bullet_id ?? focusMark?.entry_id ?? null}
                  />
                </EditorCanvas>
                <StatusBar
                  pages={measure.pages}
                  words={countWords(resume)}
                  zoom={zoom}
                  onZoom={setZoom}
                />
              </>
            )}
        panelTabs={tabList(PANEL_TABS, panelTab, "flex h-full min-w-0 items-stretch gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}
        sheet={{ snap: sheet, onSnap: setSheet, tabs: SHEET_TABS, tab: panelTab, onTab: selectTab, latestLine, hint: sheetHint }}
        notices={<div className="shrink-0 space-y-3 px-4 pt-4 empty:hidden quiet-scroll max-lg:max-h-[30%] max-lg:overflow-y-auto sm:px-6">{notices}</div>}
        commentSlotRef={setCommentEl}
        panel={
          <>
            <div id="tutor-panel-tutor" role="tabpanel" aria-label="Tutor" className={panelTab === "tutor" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
              {plan ? (
                <div className="flex min-h-0 w-full flex-1 flex-col px-4 pb-4 sm:px-6">
                  <div className="shrink-0 space-y-3 pt-4 text-sm empty:hidden">{prepStatus}</div>
                  <TutorPane
                    bridge={bridge}
                    tab="tutor"
                    onTab={() => {}}
                    showTabs={false}
                    scope={{ kind: "job", job_id: id }}
                    jobPlan={plan}
                    request={tutorRequest}
                    onLatestLine={setLatestLine}
                    lead={brief}
                    composerExtra={<KeywordButton items={keywordItems} />}
                  />
                </div>
              ) : (
                <div className="quiet-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">{brief}</div>
              )}
            </div>
            {panelTab !== "tutor" && (
              <div id={`tutor-panel-${panelTab}`} role="tabpanel" aria-label={SHEET_TABS.find((t) => t.id === panelTab)?.label} className="quiet-scroll min-h-0 flex-1 overflow-y-auto">
                <div className="px-4 py-6 sm:px-6">
                  {panelTab === "job" && (
                    <PostingTab
                      job={job}
                      quiet={quiet}
                      statusControl={statusQuiet}
                      onPatch={patch}
                      onPullResearch={pullResearch}
                    />
                  )}
                  {panelTab === "cover" && (
                    <CoverLetterTab
                      job={job}
                      quiet={quiet}
                      writing={writing}
                      error={coverError}
                      canWrite={!!resume}
                      similar={similarDraft && similarDraft.letter === job.cover_letter ? similarDraft : null}
                      onWrite={writeCoverLetter}
                      onCopy={copyCoverLetter}
                      onDownload={downloadLetter}
                      downloading={letterBusy}
                      downloadError={letterError}
                      onPatch={patch}
                    />
                  )}
                  {panelTab === "about" && <AboutMe onOpenInTutor={openInTutor} master={master} onCommitted={onMemoryCommitted} />}
                </div>
              </div>
            )}
          </>
        }
      />

      {viewingSubmitted && job.submitted_resume && job.submitted_at && (
        <SubmittedView
          resume={job.submitted_resume}
          submittedAt={job.submitted_at}
          fileName={resumeFileBase({ name: job.submitted_resume.header.name, label: job.company || job.title, date: new Date(job.submitted_at) })}
          onClose={() => setViewingSubmitted(false)}
          onReplace={replaceSnapshot}
        />
      )}

      {pageSetupOpen && resume && (
        <PageSetupDialog
          page={resume.page ?? PAGE_DEFAULTS}
          onApply={(page) => setResume((cur) => (cur ? { ...cur, page } : cur))}
          onClose={() => setPageSetupOpen(false)}
        />
      )}

      {preApply && (
        <PreApplyDialog
          issues={preApply.issues}
          copy={preApply.copy}
          onDone={(result) => {
            preApply.resolve(result);
            setPreApply(null);
          }}
        />
      )}

      {saveMaster && (
        <SaveAsMasterDialog
          plan={saveMaster.plan}
          busy={saveMasterBusy}
          onCancel={() => setSaveMaster(null)}
          onConfirm={confirmSaveMaster}
        />
      )}

      {conflict && (
        <TailoredConflictBanner conflicts={conflict.conflicts} busy={resolving} onReload={reloadTheirs} onKeepMine={keepMine} />
      )}

      <FlashToast
        message={flash.message}
        action={flash.action}
        raised={saveState === "error" && !conflict}
        onClose={() => setFlash({ message: "" })}
      />
      {!conflict && <SaveErrorToast status={saveState} onRetry={retrySaves} />}
    </div>
  );
}
