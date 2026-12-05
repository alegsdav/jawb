"use client";

import { DownloadIcon } from "@/components/icons";
import { LoadingState } from "@/components/ui/loading-state";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  bulletTextMap, emptyResume, isEmptyResume, normalizeResume, resumeToPlainText, uid,
} from "@/lib/resume";
import { PAGE_DEFAULTS } from "@/lib/doc/types";
import type { Analysis, Fact, Job, JobStatus, Resume } from "@/lib/types";
import { friendlyError, postApi } from "@/lib/api";
import { countPlaceholders, hasPlaceholder, plural } from "@/lib/facts";
import {
  bulletFeedback, carryClientState, findPlaceholder, missingAnswerFacts, normalizeAnalysis, planFill, saveAnswersInOrder,
} from "@/lib/analysis";
import { snapshotPatch } from "@/lib/outcomes";
import { applyStatusChange } from "@/lib/status";
import { isMissingRelation, isUniqueViolation, MIGRATION_HINT, OPTIONAL_JOB_COLUMNS } from "@/lib/db";
import { isMatchMap, matchFeedback } from "@/lib/posting/highlights";
import type { MatchMap } from "@/lib/posting/match";
import { sameJson, updateMaster, type MergeConflict } from "@/lib/master";
import { factListWriter, unlinkResumeFacts } from "@/lib/factStore";
import { useFacts } from "@/lib/useFacts";
import {
  addAllFromMaster, addFromMaster, applyPull, cloneForJob, compareMap, dismissAdditions, ensureBaseline, planPull,
  replaceBullet, resolveRemoval, stripBaseline, withBaseline, type PullAddition, type PullRemoval,
} from "@/lib/tailor";
import {
  applySaveAsMaster, baselineAfterMasterSave, carryDrafts, freezesSnapshot, isApplied, jobFromRow, jobPatch, mergeTailored,
  masterReplacedSince, planSaveAsMaster, planTailoredRefresh, readJob, rebaseJob, saveTailoredDocument, statusConflictOutcome, tailoredFromRow,
  writeJobIfUnchanged, type SaveAsMasterPlan,
} from "@/lib/jobSync";
import { ResumeDocument } from "@/components/ResumeDocument";
import { EMPTY_FORMAT_STATE, NOOP_COMMANDS, type DocCommands, type DocSelection, type FormatState } from "@/components/editorTypes";
import { FormatMenu } from "@/components/FormatMenus";
import { JobOverview } from "@/components/job/JobOverview";
import { REVIEW_SPLIT_KEY, ReviewPanelToggle, SplitPane } from "@/components/SplitPane";
import { BulletQuestions } from "@/components/job/BulletQuestions";
import { AppliedNotice } from "@/components/job/AppliedNotice";
import { jobLabel } from "@/lib/jobLabel";
import { CoverLetterTab, PostingTab } from "@/components/job/JobTabs";
import { CoachPanel } from "@/components/CoachPanel";
import { FactsPanel } from "@/components/FactsPanel";
import { UndoToast } from "@/components/UndoToast";
import { insertCoachedBullet, type CoachTarget } from "@/lib/coaching";
import { progressFields } from "@/lib/progress";
import { StatusSelect } from "@/components/StatusSelect";
import {
  countWords, DocToolbar, EditorToolbar, IconButton, MenuBar, MenuBarMenu, PageCount,
  PlaceholderCount, StatusBar, Toggle, ToolbarSep, useEditorShortcuts, useZoom,
} from "@/components/DocToolbar";
import { EditorCanvas } from "@/components/ZoomFrame";
import { BlankDocument, EditorSkeleton, JOB_TABS, PANEL_TABS, StatusBarFrame } from "@/components/EditorSkeleton";
import { useAddJobFlow } from "@/components/PendingJobProvider";
import { OrbDocument } from "@/components/ui/liquid-orb";
import { awaitsFirstAnalysis } from "@/lib/firstRun";
import { TabChips } from "@/components/ui/tab-chips";
import { FormatToolbar } from "@/components/FormatToolbar";
import { MenuItem, MenuSeparator } from "@/components/Menu";
import { PageSetupDialog } from "@/components/PageSetupDialog";
import { SubmittedView } from "@/components/SubmittedView";
import { PullBanner, SaveAsMasterDialog, TailoredConflictBanner } from "@/components/PullBanner";
import { FlashToast } from "@/components/FlashToast";
import { confirmPlaceholders, downloadResumePdf, resumeTexts } from "@/components/pdfDownload";
import { downloadCoverLetter, type CoverLetterKind } from "@/components/coverLetterDownload";
import { resumeFileBase } from "@/lib/fileName";
import { SaveErrorToast, useAutosaveWithRetry, worstStatus } from "@/lib/useAutosave";
import { ANALYZING_MAX_MS, claimAnalysis, failAnalysis, finishAnalysis, runState } from "@/lib/analysisRun";
import { clearOrbClock, ORB_CLOCK_FRESH_MS, orbClockStart } from "@/lib/orbFill";

type Tab = "resume" | "overview" | "job" | "cover" | "facts";
type Question = Analysis["questions"][number];
type Flash = { message: string; action?: { label: string; onClick: () => void } | null };
type Conflict = { server: Resume; serverUpdatedAt: string; conflicts: MergeConflict[] };
type OtherRun =
  | { kind: "applied" }
  | { kind: "idle" }
  | { kind: "unmounted" }
  | { kind: "failed"; error: string | null };

const REFRESH_GAP_MS = 1500;

const ANALYZING_POLL_MS = 4000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [job, setJobState] = useState<Job | null>(null);
  const [resume, setResume] = useState<Resume | null>(null);
  const [master, setMaster] = useState<Resume | null>(null);
  const [loadedTexts, setLoadedTexts] = useState<Map<string, string> | null>(null);
  const [matchMap, setMatchMap] = useState<MatchMap | null>(null);
  const [needsMaster, setNeedsMaster] = useState(false);
  const [tab, setTab] = useState<Tab>("resume");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState("");
  const [writing, setWriting] = useState(false);
  const [coverError, setCoverError] = useState("");
  const [showFeedback, setShowFeedback] = useState(true);
  const [measure, setMeasure] = useState({ pages: 1, overflowLines: 0 });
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
  const [reapply, setReapply] = useState(false);
  const facts = useFacts(supabase);
  const mirrorRef = useRef(facts.mirror);
  mirrorRef.current = facts.mirror;
  const [coachTarget, setCoachTarget] = useState<CoachTarget | null>(null);
  const [tailoredId, setTailoredId] = useState<string | null>(null);
  const [factUndo, setFactUndo] = useState<Fact | null>(null);
  const commandsRef = useRef<DocCommands | null>(null);
  const [formatState, setFormatState] = useState<FormatState>(EMPTY_FORMAT_STATE);

  const autoRan = useRef(false);
  const ownRun = useRef<string | null>(null);
  const [firstRunSettled, setFirstRunSettled] = useState(false);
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
    setLetterError("");
    setLetterBusy(false);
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
        setTailoredId(row.id);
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

  const tabTitle = job ? `${jobLabel(job)} · Jawb` : null;
  useEffect(() => {
    if (tabTitle) document.title = tabTitle;
  }, [tabTitle]);

  const analysis = job?.analysis ?? null;
  const applied = !!job && isApplied(job);
  const [appliedSeen, setAppliedSeen] = useState(applied);
  if (applied !== appliedSeen) {
    setAppliedSeen(applied);
    setReapply(false);
  }
  const quiet = applied && !reapply;
  const matchFor = useRef(id);
  matchFor.current = id;
  const reloadMatchMap = useCallback(async () => {
    const { data, error } = await supabase.from("job_tailoring").select("match_map").eq("job_id", id).maybeSingle();
    if (matchFor.current !== id) return;
    if (error && !isMissingRelation(error)) console.warn("Couldn't load the match map:", error);
    const row = data as { match_map: unknown } | null;
    setMatchMap(!error && isMatchMap(row?.match_map) ? row.match_map : null);
  }, [supabase, id]);
  useEffect(() => {
    void reloadMatchMap();
  }, [reloadMatchMap]);
  const feedback = useMemo(
    () => (matchMap && resume ? matchFeedback(matchMap, resume, loadedTexts) : bulletFeedback(analysis, resume, loadedTexts)),
    [matchMap, analysis, resume, loadedTexts],
  );
  const pending = useMemo(() => {
    if (!resume || quiet) return [];
    return [...bulletTextMap(resume).keys()].filter((bid) => feedback[bid]?.suggestion).map((bid) => ({ id: bid, rewrite: feedback[bid].suggestion }));
  }, [resume, feedback, quiet]);
  const baseline = resume?.baseline;
  const compareTo = useMemo(() => compareMap(baseline, master), [baseline, master]);
  const pull = useMemo(() => planPull(resume, master), [resume, master]);
  const replaced = useMemo(() => !!resume && !!master && masterReplacedSince(resume, master), [resume, master]);
  const placeholderCount = useMemo(() => (resume ? countPlaceholders(resumeTexts(resume)) : 0), [resume]);
  const factTexts = useMemo(() => facts.facts.map((f) => f.text), [facts.facts]);

  useEffect(() => {
    if (!job || !resume || quiet || matchMap) return;
    const next = progressFields(analysis, pending.length);
    if ((job.suggestions_total ?? null) === next.suggestions_total && (job.suggestions_pending ?? null) === next.suggestions_pending) return;
    updateJob((j) => ({ ...j, ...next }));
  }, [job, resume, quiet, matchMap, analysis, pending.length, updateJob]);
  const missingFacts = useMemo(
    () =>
      analysis && facts.status === "ready" ? missingAnswerFacts(analysis.questions, analysis.answers, factTexts, analysis.bullets) : [],
    [analysis, factTexts, facts.status],
  );

  const latest = useRef({ analysis, drafts });
  latest.current = { analysis, drafts };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const waitForOtherRun = useCallback(
    async (since: number, before: string): Promise<OtherRun> => {
      const appliedNew = async (): Promise<boolean> => {
        const server = await readJob(supabase, id).catch(() => null);
        if (!mounted.current) return false;
        if (server?.analysis && JSON.stringify(server.analysis) !== before) {
          await serial(async () => applyServerJob(server));
          return true;
        }
        return false;
      };
      let start = since;
      while (Date.now() - start < ANALYZING_MAX_MS) {
        await sleep(ANALYZING_POLL_MS);
        if (!mounted.current) return { kind: "unmounted" };
        if (await appliedNew()) return { kind: "applied" };
        if (!mounted.current) return { kind: "unmounted" };
        const state = await runState(supabase, id);
        if (!mounted.current) return { kind: "unmounted" };
        if (state.kind === "unknown") continue;
        if (state.kind === "running") {
          start = state.since;
          continue;
        }
        const again = await appliedNew();
        if (!mounted.current) return { kind: "unmounted" };
        if (again) return { kind: "applied" };
        return state.kind === "failed" ? { kind: "failed", error: state.error } : { kind: "idle" };
      }
      return { kind: "idle" };
    },
    [supabase, id, serial, applyServerJob],
  );

  const analyze = useCallback(async (retry: boolean) => {
    if (!resume) return;
    setAnalyzing(true);
    setAnalyzeError("");
    const showFailure = (failure: string | null) => {
      setAnalyzing(false);
      setFirstRunSettled(true);
      setAnalyzeError(failure ?? "The last analysis didn't finish. Try again.");
    };
    const before = JSON.stringify(jobRef.current?.analysis ?? null);
    let runId: string | null = null;
    for (;;) {
      const claim = await claimAnalysis(supabase, id, ownRun.current, retry);
      if (!mounted.current) return;
      if (claim.kind === "failed") return showFailure(claim.error);
      if (claim.kind !== "busy") {
        runId = claim.kind === "claimed" ? claim.runId : null;
        break;
      }
      setOrbSince(claim.since);
      const done = await waitForOtherRun(claim.since, before);
      if (done.kind === "unmounted") return;
      if (done.kind === "failed") {
        if (retry) continue;
        return showFailure(done.error);
      }
      if (done.kind === "applied") {
        setAnalyzing(false);
        setFirstRunSettled(true);
        return;
      }
    }
    ownRun.current = runId;
    await persistResume().catch(() => {});
    const { data, error } = await postApi<{ analysis: Analysis; saved?: boolean }>("/api/analyze", { jobId: id });
    if (error || !data?.analysis) {
      const message = error ?? "The analysis didn't come back. Try again.";
      if (runId) void failAnalysis(supabase, id, runId, message);
      setAnalyzing(false);
      setFirstRunSettled(true);
      return setAnalyzeError(message);
    }
    if (runId && data.saved) {
      ownRun.current = null;
      void finishAnalysis(supabase, id, runId);
    }
    setAnalyzing(false);
    setFirstRunSettled(true);
    const carried = carryClientState(jobRef.current?.analysis ?? null, normalizeAnalysis(data.analysis), draftsRef.current);
    setDrafts(carried.drafts);
    updateJob((j) => ({ ...j, analysis: carried.analysis }));
    setError("");
  }, [resume, persistResume, id, setDrafts, updateJob, supabase, waitForOtherRun]);

  useEffect(() => {
    if (autoRan.current || !job || !resume) return;
    autoRan.current = true;
    if (job.analysis || job.submitted_at || !job.description.trim() || isEmptyResume(resume)) {
      setFirstRunSettled(true);
      return;
    }
    void analyze(false);
  }, [job, resume, analyze]);

  useEffect(() => {
    if (orbSeen && analyzeError) clearOrbClock(id);
  }, [orbSeen, analyzeError, id]);

  function selectTab(t: Tab) {
    setTab(t);
    setError("");
  }

  const setAnalysis = (fn: (a: Analysis) => Analysis) => updateJob((j) => (j.analysis ? { ...j, analysis: fn(j.analysis) } : j));
  const patch = (p: Partial<Job>) => updateJob((j) => ({ ...j, ...p }));

  function rejectSuggestion(bulletId: string) {
    setAnalysis((a) => ({ ...a, dismissed: [...new Set([...(a.dismissed ?? []), bulletId])] }));
    setError("");
  }

  function showDocument() {
    if (!window.matchMedia("(min-width: 1024px)").matches) selectTab("resume");
  }

  function goToPlaceholder() {
    showDocument();
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(".doc-canvas input, .doc-canvas textarea");
    const el = Array.from(fields).find((f) => hasPlaceholder(f.value));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    const m = /\[[^\]\n]+\]/.exec(el.value);
    if (m) el.setSelectionRange(m.index, m.index + m[0].length);
    if (el.dataset.bullet) setReveal({ id: el.dataset.bullet, n: Date.now() });
  }

  function fillTarget(q: Question): string | null {
    if (!resume || !q.bullet_id || !q.placeholder) return null;
    const text = bulletTextMap(resume).get(q.bullet_id);
    if (text === undefined) return null;
    const suggestion = feedback[q.bullet_id]?.suggestion ?? "";
    return findPlaceholder(text, q.placeholder) || (suggestion && findPlaceholder(suggestion, q.placeholder)) ? text : null;
  }

  function fillAnswer(q: Question, value: string) {
    const text = fillTarget(q);
    if (!resume || text === null || !q.bullet_id || !q.placeholder) return;
    const next = planFill(text, feedback[q.bullet_id]?.suggestion ?? "", q.placeholder, value);
    if (next === null) return;
    const bid = q.bullet_id;
    setResume(replaceBullet(resume, bid, next));
    const show = () => {
      showDocument();
      setReveal({ id: bid, n: Date.now() });
    };
    if (tab !== "resume" && !window.matchMedia("(min-width: 1024px)").matches) {
      showFlash(`Filled ${q.placeholder} in the bullet.`, 6000, {
        label: "See bullet",
        onClick: () => {
          setFlash({ message: "" });
          show();
        },
      });
      return;
    }
    show();
    showFlash(`Filled ${q.placeholder}. Edit the bullet if it reads oddly.`, 5000);
  }

  async function writeCoverLetter() {
    if (job?.cover_letter && !confirm("Replace the current cover letter?")) return;
    setWriting(true);
    setCoverError("");
    await persistResume().catch(() => {});
    const { data, error } = await postApi<{ cover_letter: string }>("/api/cover-letter", { jobId: id });
    setWriting(false);
    if (error || typeof data?.cover_letter !== "string") return setCoverError(error ?? "The letter didn't come back. Try again.");
    patch({ cover_letter: data.cover_letter });
    setError("");
  }

  async function saveAnswers(answers: Record<string, string>): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
    const current = latest.current.analysis;
    if (!current) return { ok: false, error: "Run the analysis first." };
    const res = await saveAnswersInOrder({
      analysis: current,
      answers,
      writeMaster: factListWriter(supabase, "answer", facts.replace),
      persist: (next) => setAnalysis((a) => ({ ...a, answers: next.answers })),
    });
    if (!res.ok) {
      console.warn("Saving answers failed at", res.stage, res.error);
      return {
        ok: false,
        error: friendlyError(res.error, "Couldn't save them to your facts. Check your connection, then tap Retry."),
      };
    }
    setError("");
    return { ok: true, added: res.added };
  }

  const onSelection = useCallback((sel: DocSelection | null) => {
    if (!sel || sel.kind === "section") return;
    setCoachTarget((cur) => {
      const next = { sectionId: sel.sectionId, entryId: sel.entryId, bulletId: sel.kind === "bullet" ? sel.bulletId : null };
      return cur && cur.entryId === next.entryId && cur.bulletId === next.bulletId ? cur : next;
    });
    setTab((cur) => (cur === "resume" ? cur : "overview"));
  }, []);

  const bulletAreaRef = useRef<HTMLDivElement>(null);
  const panelScrollRef = useRef<HTMLDivElement>(null);
  const targetKey = coachTarget ? `${coachTarget.entryId}:${coachTarget.bulletId ?? ""}` : null;
  useEffect(() => {
    const box = panelScrollRef.current;
    const area = bulletAreaRef.current;
    if (!targetKey || !box || !area || !window.matchMedia("(min-width: 1024px)").matches) return;
    const top = area.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 24;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  }, [targetKey]);

  function insertBullet(target: CoachTarget, text: string, mode: "add" | "replace"): string | null {
    const cur = docLatest.current;
    if (!cur || !cur.sections.some((sec) => sec.items.some((it) => it.id === target.entryId))) return null;
    const { resume: next, bulletId } = insertCoachedBullet(cur, target, text, mode, uid());
    setResume(next);
    setReveal({ id: bulletId, n: Date.now() });
    return bulletId;
  }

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
    if (applied || analyzing) return;
    if (conflictRef.current) return setError("Resolve the save conflict above before resetting to your master resume.");
    if (!confirm(
      "Replace this job's resume with your current master resume (all its text and formatting)? " +
      "Edits you made for this job are replaced. Then the AI re-analyzes it for this job.",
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
    showFlash("Reset to your master resume. Re-analyzing…", 5000);
    await analyze(true);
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
  const statusSelect = <StatusSelect value={job.status} onChange={changeStatus} form />;
  const statusQuiet = <StatusSelect value={job.status} onChange={changeStatus} />;
  const firstRun = !firstRunSettled && awaitsFirstAnalysis(job, resume ? isEmptyResume(resume) : null, analyzeError);
  if (firstRun && !orbSeen) {
    setOrbSeen(true);
    setOrbStart(orbClockStart(id, ORB_CLOCK_FRESH_MS));
  }
  const orbDone = orbSeen && !firstRun && !!job.analysis && !orbFilled;
  const showOrb = firstRun || orbDone;
  const docBar = !!resume && !needsMaster && !showOrb;
  const panelTab: Tab = tab === "resume" ? "overview" : tab;
  const quietText = "whitespace-nowrap rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg";
  const questionId = coachTarget?.bulletId ?? null;

  const questions =
    analysis && !quiet ? (
      <BulletQuestions
        questions={questionId ? analysis.questions.filter((q) => q.bullet_id === questionId && !analysis.answers?.[q.id]?.trim()) : []}
        analysis={analysis}
        drafts={drafts}
        onDraftsChange={setDrafts}
        onSaveAnswers={saveAnswers}
        missingFacts={missingFacts}
        canFill={(q) => fillTarget(q) !== null}
        onFill={fillAnswer}
      />
    ) : null;

  const coach =
    coachTarget && resume ? (
      <CoachPanel
        key={`${coachTarget.entryId}:${coachTarget.bulletId ?? ""}`}
        resume={resume}
        resumeId={tailoredId}
        jobId={id}
        target={coachTarget}
        facts={facts}
        onInsert={insertBullet}
        disabledReason={quiet ? "You've applied with this copy. Turn on “Keep editing (for a re-apply)” to coach it again." : undefined}
      />
    ) : null;

  const notices = (
    <>
      {migrationHint && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-[13px]">
          <span className="flex-1 text-muted">
            {MIGRATION_HINT} Until then, some details (deadlines, the copy of what you sent, interview tracking, progress on the
            dashboard) aren&apos;t saved.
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
        statusSelect={statusSelect}
        reapply={reapply}
        onReapply={setReapply}
        onViewSubmitted={() => setViewingSubmitted(true)}
      />
      {docBar && !quiet && (
        <PullBanner
          plan={pull}
          replaced={replaced}
          resetBusy={analyzing}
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

  const tabList = (tabs: readonly (readonly [Tab, string])[], current: Tab, className: string) => (
    <TabChips
      ariaLabel="Job sections"
      className={className}
      tabClassName="-mb-px text-[13px]"
      active={current}
      onSelect={selectTab}
      tabs={tabs.map(([key, label]) => ({
        key,
        label: key === "facts" ? `Facts (${facts.facts.length})` : label,
        extra: key === "overview" && analyzeError && !quiet ? <span className="text-bad" aria-label="Analysis failed">!</span> : null,
      }))}
    />
  );

  const topBar = (
    <DocToolbar>
      {!needsMaster && (
        <div className="ml-2 whitespace-normal sm:whitespace-nowrap [&>div]:gap-0 [&_button[aria-haspopup]]:px-1.5 [&_[role=menu]]:min-w-44 sm:[&>div]:gap-0.5 sm:[&_button[aria-haspopup]]:px-2 sm:[&_[role=menu]]:min-w-56">
          <MenuBar>
            <MenuBarMenu label="File">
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
                disabled={applied || analyzing}
                hint={applied ? "Locked: this job is marked Applied" : undefined}
                danger
              >
                Reset to master resume…
              </MenuItem>
            </MenuBarMenu>
            <FormatMenu commandsRef={commandsRef} fmt={formatState} />
          </MenuBar>
        </div>
      )}
      <ReviewPanelToggle placement="editor" />
    </DocToolbar>
  );

  return (
    <div className="flex min-h-[calc(100dvh-7rem)] flex-col sm:min-h-[calc(100dvh-7.5rem)] lg:h-full lg:min-h-0">
      <SplitPane storageKey={REVIEW_SPLIT_KEY}>
        <section className={`flex min-w-0 flex-col lg:min-h-0 ${tab === "resume" ? "flex-1" : "max-lg:flex-none"}`}>
          <div className="sticky top-0 z-10 shrink-0">
            {topBar}
            <div className="flex h-9 items-center border-b border-border bg-surface px-3 lg:hidden">
              {tabList(JOB_TABS, tab, "flex h-full min-w-0 flex-1 items-stretch gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}
            </div>
          </div>

          <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${tab === "resume" ? "" : "max-lg:hidden"}`}>
            {!needsMaster && (
              <div className="shrink-0">
                <EditorToolbar>
                  <div ref={setSlot} className="flex shrink-0 items-center">
                    {(!resume || showOrb) && <FormatToolbar fmt={EMPTY_FORMAT_STATE} commands={NOOP_COMMANDS} />}
                  </div>
                  <ToolbarSep />
                  {docBar && !quiet && <Toggle on={showFeedback} onChange={setShowFeedback} label="Highlights" />}
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    {docBar && (
                      <>
                        {!quiet && !analyzing && analyzeError ? (
                          <button type="button" className={`${quietText} text-bad lg:hidden`} onClick={() => selectTab("overview")}>
                            Analysis failed
                          </button>
                        ) : null}
                        {!quiet && <PlaceholderCount count={placeholderCount} onClick={goToPlaceholder} />}
                        <span className="hidden md:inline-flex"><PageCount {...measure} /></span>
                      </>
                    )}
                    <IconButton label={pdfBusy ? "Building PDF…" : "Download PDF"} onClick={downloadPdf} disabled={pdfBusy || !resume}>
                      <DownloadIcon />
                    </IconButton>
                  </div>
                </EditorToolbar>
              </div>
            )}

            {needsMaster ? (
              <div className="mx-4 my-4 rounded-lg border border-border p-6 text-center space-y-3 sm:mx-8 sm:p-10">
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
                  className="pb-6"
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
                <BlankDocument zoom={zoom} className="min-w-0 flex-1 pb-6 lg:min-h-0 lg:overflow-auto quiet-scroll" />
                <StatusBarFrame />
              </>
            ) : (
              <>
                <EditorCanvas zoom={zoom} className="min-w-0 flex-1 pb-6 lg:min-h-0 lg:overflow-auto quiet-scroll">
                  <ResumeDocument
                    value={resume}
                    onChange={setResume}
                    feedback={quiet ? undefined : feedback}
                    showHighlights={showHighlights}
                    baseline={compareTo}
                    showChanges={showHighlights}
                    onReject={rejectSuggestion}
                    onMeasure={setMeasure}
                    actionsSlot={slot}
                    commentSlot={commentEl}
                    reveal={reveal}
                    quiet={quiet}
                    onSelectionChange={onSelection}
                    commandsRef={commandsRef}
                    onFormatStateChange={setFormatState}
                    focusId={coachTarget ? (coachTarget.bulletId ?? coachTarget.entryId) : null}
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
          </div>
        </section>

        <section
          className={`flex min-w-0 flex-col lg:min-h-0 ${
            tab === "resume" ? "max-lg:invisible max-lg:h-0 max-lg:overflow-hidden" : "max-lg:flex-1"
          }`}
        >
          <div className="hidden app-bar shrink-0 items-stretch border-b border-border pl-6 pr-1.5 lg:flex">
            {tabList(PANEL_TABS, panelTab, "flex h-full min-w-0 items-stretch gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}
            <ReviewPanelToggle placement="panel" />
          </div>
          <div ref={panelScrollRef} className="quiet-scroll min-h-0 flex-1 lg:overflow-y-auto">
            <div className="mx-auto w-full max-w-[760px] px-4 py-6 sm:px-6">
              {panelTab === "overview" && (
                <JobOverview
                  job={job}
                  quiet={quiet}
                  applied={applied}
                  analysis={analysis}
                  analyzing={analyzing}
                  analyzeError={analyzeError}
                  disabledReason={needsMaster ? "Import your resume first, then the analysis runs automatically." : undefined}
                  loadingResume={!needsMaster && !resume}
                  notices={notices}
                  statusControl={statusQuiet}
                  onPatch={patch}
                  onDelete={deleteJob}
                  onAnalyze={() => void analyze(true)}
                  onOpenPosting={() => selectTab("job")}
                  commentSheet={tab === "resume"}
                  onCommentSlot={setCommentEl}
                  bulletAreaRef={bulletAreaRef}
                  questions={questions}
                  coach={coach}
                  resume={resume}
                />
              )}
              {panelTab === "job" && <PostingTab job={job} onPatch={patch} />}
              {panelTab === "cover" && (
                <CoverLetterTab
                  job={job}
                  quiet={quiet}
                  writing={writing}
                  error={coverError}
                  canWrite={!!resume}
                  onWrite={writeCoverLetter}
                  onCopy={copyCoverLetter}
                  onDownload={downloadLetter}
                  downloading={letterBusy}
                  downloadError={letterError}
                  onPatch={patch}
                />
              )}
              {panelTab === "facts" && (
                <FactsPanel
                  facts={facts.facts}
                  status={facts.status}
                  error={facts.error}
                  onAdd={(lines) => facts.add(lines.map((text) => ({ text, source: "manual" })))}
                  onEdit={facts.edit}
                  onDelete={async (f) => {
                    if (await facts.remove([f.id])) setFactUndo(f);
                  }}
                />
              )}
            </div>
          </div>
        </section>
      </SplitPane>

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

      {factUndo && (
        <UndoToast
          message="Fact deleted"
          onUndo={() => {
            void facts.restore([factUndo]);
            setFactUndo(null);
          }}
          onClose={() => setFactUndo(null)}
        />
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
