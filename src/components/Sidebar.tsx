"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { signOut } from "@/app/login/actions";
import { STATUSES, type JobStatus } from "@/lib/types";
import {
  NAV_JOB_COLS, NAV_JOB_COLS_NAMED, clearLocalNav, localNavPresent, navJob, navStateFromRows, readPins, readVisits, savePins,
  saveVisits, sidebarJobs, visitsToUpload, withPin, withoutPin, withoutVisit,
  type NavJob, type NavRow, type Visits,
} from "@/lib/jobNav";
import { jobName } from "@/lib/jobLabel";
import { isMissingColumn } from "@/lib/db";
import { UNTITLED, type PendingJob } from "@/lib/pendingJob";
import { useAddJobFlow } from "./PendingJobProvider";
import { WORD_MS } from "./FlowText";
import { useSidebar } from "./sidebarState";
import { ICON, JOB_MORE_RIGHT, JOB_ROW, ROW, ROW_ACTIVE, ROW_BASE, ROW_IDLE } from "./sidebarRows";
import { SidebarResizeHandle } from "./SidebarResizeHandle";
import { Menu, MenuItem, MenuSeparator } from "./Menu";
import { useAccount } from "./account";
import { UsageBreakdown, useUsage } from "./UsageMeter";
import { UsageRing } from "./UsageRing";
import { SidebarAddJob } from "./SidebarAddJob";
import { SearchJobsModal } from "./SearchJobsModal";
import { DocIcon, HomeIcon, MoreIcon, SearchIcon, SidebarIcon, Wordmark } from "./icons";

/** Module-wide: the one-time upload of this device's local pins and visits is running (dev StrictMode and a focus
 *  reload can start a second load meanwhile; that one skips the upload). */
let uploadingLocalNav = false;

const JOBS_COLLAPSED_KEY = "jawb:sidebar-jobs-collapsed";

const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.value, s.label])) as Record<JobStatus, string>;

const MORE_BTN =
  "flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-md text-muted opacity-0 transition-opacity duration-150 hover:bg-fg/[0.06] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none";

type RowActions = {
  open: (id: string) => void;
  pin: (id: string) => void;
  rename: (id: string) => void;
  endRename: (id: string, value: string | null) => void;
  remove: (j: NavJob) => void;
};

function FadeText({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflows(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <span ref={ref} data-overflows={overflows ? "" : undefined} className={`row-fade min-w-0 overflow-hidden whitespace-nowrap ${className}`}>
      {text}
    </span>
  );
}

function JobRow({
  j, active, pinned, renaming, a,
}: { j: NavJob; active: boolean; pinned: boolean; renaming: boolean; a: RowActions }) {
  const label = jobName(j);
  return (
    <li data-job-id={j.id} className="group relative">
      {renaming ? (
        <input
          autoFocus
          defaultValue={jobName(j)}
          aria-label="Job name"
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              a.endRename(j.id, e.currentTarget.value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              a.endRename(j.id, null);
            }
          }}
          onBlur={(e) => a.endRename(j.id, e.currentTarget.value)}
          className={`${ROW_BASE} bg-fg/[0.06] px-2 outline-none ring-1 ring-fg/25`}
        />
      ) : (
        <Link
          href={`/jobs/${j.id}`}
          onClick={() => a.open(j.id)}
          aria-current={active ? "page" : undefined}
          className={`${JOB_ROW} overflow-hidden ${active ? ROW_ACTIVE : ROW_IDLE}`}
        >
          <FadeText text={label} className="flex-1" />
          <span className="sr-only">
            , {STATUS_LABEL[j.status]}
            {pinned ? ", pinned" : ""}
          </span>
        </Link>
      )}
      {!renaming && (
        // The popup is portalled (fixed, in document.body): the sidebar's nav and scrolling job list would clip it.
        <div className={`absolute ${JOB_MORE_RIGHT} top-1/2 z-10 -translate-y-1/2`}>
          <Menu label={<MoreIcon className="h-4 w-4" />} title={`More options for ${label}`} buttonClassName={MORE_BTN} portal>
            <MenuItem onSelect={() => a.pin(j.id)}>{pinned ? "Unpin" : "Pin"}</MenuItem>
            <MenuItem onSelect={() => a.rename(j.id)}>Rename</MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={() => a.remove(j)}>
              Delete
            </MenuItem>
          </Menu>
        </div>
      )}
    </li>
  );
}

function PendingRow({ pending, path }: { pending: PendingJob; path: string }) {
  const id = pending.status === "named" ? pending.id : null;
  const active = path === "/jobs/new" || (id !== null && path === `/jobs/${id}`);
  const className = `${JOB_ROW} overflow-hidden ${active ? ROW_ACTIVE : ROW_IDLE}`;
  const label =
    pending.status === "named" ? (
      <span aria-label={pending.label} className="row-fade min-w-0 flex-1 overflow-hidden whitespace-nowrap">
        {pending.label.split(" ").map((word, i) => (
          <span key={i} aria-hidden="true" className="ai-fade inline-block whitespace-pre" style={{ animationDelay: `${i * WORD_MS}ms` }}>
            {i > 0 ? ` ${word}` : word}
          </span>
        ))}
      </span>
    ) : (
      <span className="row-fade min-w-0 flex-1 overflow-hidden whitespace-nowrap">{UNTITLED}</span>
    );
  return (
    <li data-job-id={id ?? undefined}>
      {id ? (
        <Link href={`/jobs/${id}`} aria-current={active ? "page" : undefined} className={className}>
          {label}
        </Link>
      ) : (
        <div aria-current={active ? "page" : undefined} className={className}>
          {label}
        </div>
      )}
    </li>
  );
}

const TOGGLE =
  "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-fg/[0.06] hover:text-fg";

export function Sidebar({ peek = false, onExpand }: { peek?: boolean; onExpand?: () => void }) {
  const account = useAccount();
  const usage = useUsage();
  const supabase = useMemo(() => createClient(), []);
  const path = usePathname();
  const router = useRouter();
  const { setCollapsed } = useSidebar();
  const { pending } = useAddJobFlow();
  const [flowedId, setFlowedId] = useState<string | null>(null);
  const flowingId = pending?.status === "named" ? pending.id : null;
  useEffect(() => {
    if (!flowingId) return;
    const t = setTimeout(() => setFlowedId(flowingId), 1200);
    return () => clearTimeout(t);
  }, [flowingId]);
  const [jobs, setJobs] = useState<NavJob[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  // The recent jobs list's collapse (the Jobs heading's chevron). Read from storage after mount, so the server and the
  // first client render agree.
  const [jobsCollapsed, setJobsCollapsed] = useState(false);
  const jobsListId = useId();
  // Visits are recorded (here and on the account) but no longer order the list: jobs stay in creation order.
  const [, setVisits] = useState<Visits>({});
  const [pins, setPins] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Mirrors renamingId for handlers: Enter unmounts the input, and that blur must not save a second time.
  const renamingRef = useRef<string | null>(null);
  const navReady = useRef(false);
  const pendingOpens = useRef<Visits>({});
  // Bumped by every write to job_nav, and counted while in flight: a read that overlaps a write can't put back older state.
  const navWrites = useRef(0);
  const navInFlight = useRef(0);
  const drafts = useRef(new Map<string, string | null>());
  const clickedId = useRef<string | null>(null);
  useEffect(() => {
    try {
      setJobsCollapsed(localStorage.getItem(JOBS_COLLAPSED_KEY) === "1");
    } catch {
    }
  }, []);

  function toggleJobs() {
    const next = !jobsCollapsed;
    setJobsCollapsed(next);
    try {
      localStorage.setItem(JOBS_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
    }
  }

  // Load this device's visits and pins (storage is not read during render: the server has none).
  useEffect(() => {
    setVisits(readVisits());
    setPins(readPins());
  }, []);

  const recordOpen = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      setVisits((cur) => ({ ...cur, [id]: now }));
      if (!navReady.current) {
        pendingOpens.current[id] = now;
        return;
      }
      navWrites.current++;
      navInFlight.current++;
      const send = async () => {
        try {
          const { data, error } = await supabase.rpc("record_job_visit", { p_job: id });
          if (error) return console.warn("Sidebar: recording the visit failed:", error.message);
          if (typeof data === "string") setVisits((cur) => ({ ...cur, [id]: data }));
        } finally {
          navInFlight.current--;
        }
      };
      void send();
    },
    [supabase],
  );

  // A job page counts as a visit however it was reached: a click already recorded it, a direct load didn't.
  useEffect(() => {
    const skip = clickedId.current;
    clickedId.current = null;
    const m = /^\/jobs\/([^/]+)/.exec(path);
    if (!m || m[1] === "new") return;
    const id = decodeURIComponent(m[1]);
    if (skip !== id) recordOpen(id);
  }, [path, recordOpen]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const quiet = navInFlight.current === 0;
      const writes = navWrites.current;
      const [jobsRes, navRes] = await Promise.all([
        supabase.from("jobs").select(NAV_JOB_COLS_NAMED).order("created_at", { ascending: false }),
        supabase.from("job_nav").select("job_id, visited_at, pinned_at"),
      ]);
      if (!alive) return;
      const named = !jobsRes.error || !isMissingColumn(jobsRes.error)
        ? jobsRes
        : await supabase.from("jobs").select(NAV_JOB_COLS).order("created_at", { ascending: false });
      if (!alive) return;
      if (named.error) return console.warn("Sidebar: loading jobs failed:", named.error.message);
      const list = withDrafts(((named.data ?? []) as unknown as Record<string, unknown>[]).map(navJob));
      // The jobs go on screen together with the account's pins and visits, so the Pinned section doesn't pop in
      // above the recent list a moment later (and push it down).
      const showJobs = () => {
        setJobs(list);
        setLoaded(true);
      };

      if (navRes.error) {
        console.warn("Sidebar: loading the job order failed:", navRes.error.message);
        return showJobs();
      }

      navReady.current = true;
      let rows = (navRes.data ?? []) as NavRow[];
      const pending = { ...pendingOpens.current };
      if (!uploadingLocalNav && (localNavPresent() || Object.keys(pending).length)) {
        uploadingLocalNav = true;
        try {
          const ids = list.map((j) => j.id);
          const known = new Set(ids);
          const account = navStateFromRows(rows);
          const local = { visits: { ...readVisits(), ...pending }, pins: readPins() };
          let ok = true;
          // Oldest pin first, so the newest local pin is also the newest on the account.
          for (const id of local.pins.filter((p) => known.has(p) && !account.pins.includes(p)).reverse()) {
            const { error } = await supabase.rpc("set_job_pinned", { p_job: id, p_pinned: true });
            if (error) {
              ok = false;
              console.warn("Sidebar: moving a pin to the account failed:", error.message);
              break;
            }
          }
          const visitRows = visitsToUpload(local.visits, account.visits, ids);
          if (ok && visitRows.length) {
            const { error } = await supabase.from("job_nav").upsert(visitRows, { onConflict: "job_id", ignoreDuplicates: false });
            if (error) {
              ok = false;
              console.warn("Sidebar: moving visits to the account failed:", error.message);
            }
          }
          if (ok) {
            clearLocalNav();
            pendingOpens.current = {};
            const again = await supabase.from("job_nav").select("job_id, visited_at, pinned_at");
            if (!again.error) rows = (again.data ?? []) as NavRow[];
          }
        } finally {
          uploadingLocalNav = false;
        }
      }

      // Skip the apply if any write overlapped this read: the write's own state is already on screen.
      if (!alive) return;
      if (!quiet || navInFlight.current > 0 || navWrites.current !== writes) return showJobs();
      const state = navStateFromRows(rows);
      showJobs();
      setVisits(state.visits);
      setPins(state.pins);
    };
    void load();
    window.addEventListener("focus", load);
    window.addEventListener("jawb:job-added", load);
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("jawb:job-added", load);
    };
  }, [supabase, path]);

  useEffect(() => {
    const onDraft = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; name: string | null }>).detail;
      if (!d) return;
      drafts.current.set(d.id, d.name);
      setJobs((cur) => cur.map((j) => (j.id === d.id ? { ...j, name: d.name } : j)));
    };
    window.addEventListener("jawb:job-name-draft", onDraft);
    return () => window.removeEventListener("jawb:job-name-draft", onDraft);
  }, []);

  function withDrafts(list: NavJob[]): NavJob[] {
    return list.map((j) => {
      if (!drafts.current.has(j.id)) return j;
      const draft = drafts.current.get(j.id) ?? null;
      if ((j.name ?? null) === draft) {
        drafts.current.delete(j.id);
        return j;
      }
      return { ...j, name: draft };
    });
  }

  function openJob(id: string) {
    clickedId.current = id;
    recordOpen(id);
  }

  function togglePin(id: string) {
    const pin = !pins.includes(id);
    const next = pin ? withPin(pins, id) : withoutPin(pins, id);
    setPins(next);
    if (!navReady.current) {
      savePins(next);
      return;
    }
    navWrites.current++;
    navInFlight.current++;
    const send = async () => {
      try {
        const { error } = await supabase.rpc("set_job_pinned", { p_job: id, p_pinned: pin });
        if (!error) return;
        console.warn("Sidebar: saving the pin failed:", error.message);
        setPins((cur) => (pin ? withoutPin(cur, id) : withPin(cur, id)));
      } finally {
        navInFlight.current--;
      }
    };
    void send();
  }

  function startRename(id: string) {
    renamingRef.current = id;
    setRenamingId(id);
  }

  function endRename(id: string, value: string | null) {
    if (renamingRef.current !== id) return;
    renamingRef.current = null;
    setRenamingId(null);
    const name = value?.trim() || null;
    const was = jobs.find((j) => j.id === id);
    if (!was || name === jobName(was) || (name === null && !was.name?.trim())) return;
    void renameJob(id, name, was.name ?? null);
  }

  async function renameJob(id: string, name: string | null, was: string | null) {
    drafts.current.delete(id);
    const show = (n: string | null, updatedAt?: string) =>
      setJobs((cur) => cur.map((j) => (j.id === id ? { ...j, name: n, updated_at: updatedAt ?? j.updated_at } : j)));
    show(name);
    const { data, error } = await supabase.from("jobs").update({ name }).eq("id", id).select("id, updated_at").single();
    if (error || !data) {
      console.warn("Sidebar: renaming the job failed:", error?.message);
      show(was);
      return;
    }
    show(name, String(data.updated_at));
    window.dispatchEvent(new CustomEvent("jawb:job-renamed", { detail: { id, name } }));
  }

  async function deleteJob(j: NavJob) {
    if (!window.confirm("Delete this job and its tailored copy?")) return;
    const { error } = await supabase.from("jobs").delete().eq("id", j.id);
    if (error) return console.warn("Sidebar: deleting the job failed:", error.message);
    // The database cascade removes the job's account row; here it leaves the lists and this device's copy.
    navWrites.current++;
    setJobs((cur) => cur.filter((x) => x.id !== j.id));
    setPins((cur) => withoutPin(cur, j.id));
    setVisits((cur) => withoutVisit(cur, j.id));
    delete pendingOpens.current[j.id];
    if (!navReady.current) {
      savePins(withoutPin(readPins(), j.id));
      saveVisits(withoutVisit(readVisits(), j.id));
    }
    window.dispatchEvent(new CustomEvent("jawb:jobs-changed", { detail: { id: j.id } }));
    if (path === `/jobs/${j.id}`) router.push("/");
  }

  const actions: RowActions = { open: openJob, pin: togglePin, rename: startRename, endRename, remove: deleteJob };

  const namedId = pending?.status === "named" ? pending.id : null;
  const handedOver = namedId !== null && flowedId === namedId && jobs.some((j) => j.id === namedId);
  const pendingRow = pending && !handedOver ? pending : null;
  const hiddenId = pendingRow ? namedId : null;
  const { pinned, recent } = sidebarJobs(hiddenId ? jobs.filter((j) => j.id !== hiddenId) : jobs, pins);
  const pinnedIds = new Set(pins);

  const link = (href: string, text: string, active: boolean, icon: React.ReactNode) => (
    <Link href={href} aria-current={active ? "page" : undefined} className={`${ROW} overflow-hidden ${active ? ROW_ACTIVE : ROW_IDLE}`}>
      {icon}
      <span>{text}</span>
    </Link>
  );

  const row = (j: NavJob) => (
    <JobRow
      key={j.id}
      j={j}
      active={path === `/jobs/${j.id}`}
      pinned={pinnedIds.has(j.id)}
      renaming={renamingId === j.id}
      a={actions}
    />
  );
  const sectionHeading = (text: string) => (
    <h2 className="overflow-hidden whitespace-nowrap px-2 pt-1 pb-0.5 text-[13px] text-muted">{text}</h2>
  );

  return (
    <>
      <nav
        aria-label="Workspace"
        className={`relative flex flex-col gap-4 overflow-hidden px-3 pb-3 pt-[var(--bar-top)] text-[14px] ${peek ? "h-full w-full" : "h-dvh w-[var(--sidebar-w)]"}`}
      >
        {peek ? (
          <>
            <button
              type="button"
              onClick={onExpand}
              aria-label="Expand sidebar"
              aria-expanded={false}
              className={`absolute left-[var(--toggle-left)] top-[var(--toggle-top)] ${TOGGLE}`}
            >
              <SidebarIcon className="h-[18px] w-[18px] shrink-0" />
            </button>
            {/* Keeps the rail's header row (one 36px bar row, see the rail below), so the menu sits at the same spot as in the rail. No Wordmark here. */}
            <div aria-hidden className="-mb-px h-[var(--bar-h)] shrink-0" />
          </>
        ) : (
          // The header row is the editor bar's row (9..45 in window y): the toggle is centred on it, at --toggle-top.
          // -mb-px: the row's last pixel is the bar's divider, so the nav's gap below ends where it did before (Dashboard at 60).
          // -mr-1.5: the nav's rows end 6px short of the rail's edge (see the list's -mr-3), so the toggle's hover box ends there too.
          <div className="-mb-px -mr-1.5 flex h-[var(--bar-h)] shrink-0 items-center">
            <Link href="/" className="flex h-8 min-w-0 items-center px-2">
              <Wordmark />
            </Link>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Collapse sidebar"
              aria-expanded
              className={`ml-auto ${TOGGLE}`}
            >
              <SidebarIcon className="h-[18px] w-[18px] shrink-0" />
            </button>
          </div>
        )}

        {/* Everything but the header and the profile scrolls together: the links, the search and the jobs. The list
            reaches the rail's right edge (-mr-3 undoes the nav's right padding), so the scrollbar sits against the canvas. */}
        <div
          tabIndex={0}
          role="region"
          aria-label="Sidebar contents"
          className="sidebar-scroll -mr-3 min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        >
          <div className="flex flex-col gap-4">
            <div className="space-y-px">
              {link("/", "Dashboard", path === "/", <HomeIcon className={ICON} />)}
              {link("/resume", "Master resume", path.startsWith("/resume"), <DocIcon className={ICON} />)}
              <button type="button" aria-haspopup="dialog" onClick={() => setSearchOpen(true)} className={`${ROW} ${ROW_IDLE} cursor-pointer`}>
                <SearchIcon className={ICON} />
                <span>Search</span>
              </button>
              <SidebarAddJob />
            </div>

            <div className="space-y-2">
              {pinned.length > 0 && (
                <section>
                  {sectionHeading("Pinned")}
                  <ul className="space-y-px" aria-label="Pinned jobs">
                    {pinned.map(row)}
                  </ul>
                </section>
              )}
              {loaded && (recent.length > 0 || pendingRow) && (
                <section>
                  <h2 className="overflow-hidden whitespace-nowrap px-2 pt-1 pb-0.5 text-[13px] text-muted">
                    <button
                      type="button"
                      onClick={toggleJobs}
                      aria-expanded={!jobsCollapsed}
                      aria-controls={jobsListId}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md"
                    >
                      Jobs
                      <svg
                        viewBox="0 0 12 12"
                        aria-hidden="true"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className={`h-3 w-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${jobsCollapsed ? "-rotate-90" : ""}`}
                      >
                        <path d="M2.5 4.25 6 7.75l3.5-3.5" />
                      </svg>
                    </button>
                  </h2>
                  <ul id={jobsListId} hidden={jobsCollapsed} className="space-y-px" aria-label="Jobs">
                    {pendingRow && <PendingRow key={pendingRow.key} pending={pendingRow} path={path} />}
                    {recent.map(row)}
                  </ul>
                </section>
              )}
            </div>
          </div>
        </div>

        {/* The profile sits below the scrolling list (never under it) and is never faded: the list itself fades out
            above it (a mask on the list, so it works on the rail's grey and the peek's glass alike). */}
        <div className="relative -mr-3">
          <Menu
            portal
            buttonClassName={`${ROW} ${ROW_IDLE} cursor-pointer overflow-hidden aria-expanded:bg-fg/[0.06] ${
              path.startsWith("/account") ? "bg-fg/[0.05]" : ""
            }`}
            label={
              <>
                <UsageRing usage={usage}>
                  <Avatar name={account?.name ?? ""} url={account?.avatarUrl ?? null} />
                </UsageRing>
                <FadeText text={account?.name ?? "Account"} className="flex-1 text-left text-fg" />
              </>
            }
          >
            <MenuItem onSelect={() => router.push("/account")}>Account</MenuItem>
            <MenuItem onSelect={() => void signOut()}>Sign out</MenuItem>
            <MenuSeparator />
            <UsageBreakdown usage={usage} />
          </Menu>
        </div>
      </nav>
    {/* The rail's drag handle (not in the peek): it straddles the rail's right edge, outside the nav's clip. */}
    {!peek && <SidebarResizeHandle />}
    <SearchJobsModal open={searchOpen} onClose={() => setSearchOpen(false)} jobs={jobs} onOpen={openJob} />
    </>
  );
}

function Avatar({ name, url }: { name: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- a small remote avatar; no image optimisation needed
    return <img src={url} alt="" referrerPolicy="no-referrer" className="h-6 w-6 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-fg/[0.12] text-[11px] uppercase text-fg">
      {name.trim().charAt(0) || "?"}
    </span>
  );
}
