"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isMissingRelation } from "@/lib/db";
import { signOut } from "@/app/login/actions";
import { STATUSES, type JobStatus } from "@/lib/types";
import {
  NAV_JOB_COLS, clearLocalNav, localNavPresent, navJob, navStateFromRows, readPins, readVisits, recordVisit, savePins,
  saveVisits, sidebarJobs, visitsToUpload, withPin, withVisit, withoutPin, withoutVisit,
  type NavJob, type NavRow, type Visits,
} from "@/lib/jobNav";
import { jobLabel } from "@/lib/jobLabel";
import { useSidebar } from "./sidebarState";
import { ICON, JOB_ROW, ROW, ROW_ACTIVE, ROW_BASE, ROW_IDLE } from "./sidebarRows";
import { SidebarResizeHandle } from "./SidebarResizeHandle";
import { Menu, MenuItem, MenuSeparator } from "./Menu";
import { useAccount } from "./account";
import { UsageMeter } from "./UsageMeter";
import { SidebarAddJob } from "./SidebarAddJob";
import { SearchJobsModal } from "./SearchJobsModal";
import { DocIcon, HomeIcon, MoreIcon, SearchIcon, SidebarIcon, Wordmark } from "./icons";

/** Module-wide: the one-time upload of this device's local pins and visits is running (dev StrictMode and a focus
 *  reload can start a second load meanwhile; that one skips the upload). */
let uploadingLocalNav = false;

/** This device's memory of whether the recent jobs list is collapsed ("1" or "0"). */
const JOBS_COLLAPSED_KEY = "jawb:sidebar-jobs-collapsed";

const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.value, s.label])) as Record<JobStatus, string>;

/**
 * The row's ⋯ button (26px). Hidden until the row is hovered or focused, or its menu is open; always
 * shown on touch screens, which have no hover.
 */
const MORE_BTN =
  "flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-md text-muted opacity-0 transition-opacity duration-150 hover:bg-fg/[0.06] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none";

/** What a job row can ask the sidebar to do. */
type RowActions = {
  open: (id: string) => void;
  pin: (id: string) => void;
  rename: (id: string) => void;
  endRename: (id: string, value: string | null) => void;
  remove: (j: NavJob) => void;
};

/**
 * A label on one line that fades out at its right edge when it is wider than its box (no ellipsis). The fade is a
 * mask, so it works on any background. `data-overflows` is set only while the text really overflows: each label
 * measures itself (scrollWidth against clientWidth) and again whenever its box is resized.
 */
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
  const label = jobLabel(j);
  return (
    <li data-job-id={j.id} className="group relative">
      {renaming ? (
        <input
          autoFocus
          defaultValue={j.title}
          aria-label="Job title"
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
          className={`${ROW_BASE} w-full bg-fg/[0.06] px-2 text-fg outline-none ring-1 ring-fg/25`}
        />
      ) : (
        <Link
          href={`/jobs/${j.id}`}
          onClick={() => a.open(j.id)}
          aria-current={active ? "page" : undefined}
          className={`${JOB_ROW} overflow-hidden ${active ? ROW_ACTIVE : ROW_IDLE}`}
        >
          <FadeText text={label} className="flex-1" />
          {/* The label already says the company, so this only adds the status and pin. */}
          <span className="sr-only">
            , {STATUS_LABEL[j.status]}
            {pinned ? ", pinned" : ""}
          </span>
        </Link>
      )}
      {!renaming && (
        // The popup is portalled (fixed, in document.body): the sidebar's nav and scrolling job list would clip it.
        // z-10: the ⋯ button sits over the label's faded right edge, on its own layer.
        <div className="absolute right-1 top-1/2 z-10 -translate-y-1/2">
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

/** The sidebar's toggle (32px, 18px glyph): collapses the rail, or expands from the peek (same spot, same look). */
const TOGGLE =
  "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted hover:bg-fg/[0.06] hover:text-fg";

/**
 * Desktop (lg and up) navigation: Dashboard, the master resume, Search (a dialog over the page) and Add job; then the
 * jobs (pinned ones first, then recent, which can be collapsed); then the usage meter (only when running low) and the profile button
 * (Account and Sign out). Drawn two ways, by AppShell: the rail on the grey window chrome, or, while collapsed, the
 * same menu in the full-height panel that hovering the expand button opens (the "peek"). The menu sits at the same
 * window coordinates in both; the peek has no Wordmark, and its toggle floats over the expand button. `peek` changes
 * the header (the rail's Wordmark and collapse toggle, or the peek's spacer and expand toggle). It stays mounted
 * either way and keeps recording visits. Phones and tablets keep the header and bottom tab bar instead.
 */
export function Sidebar({ peek = false, onExpand }: { peek?: boolean; onExpand?: () => void }) {
  const account = useAccount();
  const supabase = useMemo(() => createClient(), []);
  const path = usePathname();
  const router = useRouter();
  const { setCollapsed } = useSidebar();
  const [jobs, setJobs] = useState<NavJob[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  // The recent jobs list's collapse (the Jobs heading's chevron). Read from storage after mount, so the server and the
  // first client render agree.
  const [jobsCollapsed, setJobsCollapsed] = useState(false);
  const jobsListId = useId();
  // Per-device memory (localStorage): when each job was last opened, and the pinned job ids, newest pin first.
  // Visits are recorded (here and on the account) but no longer order the list: jobs stay in creation order.
  const [, setVisits] = useState<Visits>({});
  const [pins, setPins] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // False until the first read: the Jobs section stays out of the sidebar until the list is known.
  const [loaded, setLoaded] = useState(false);
  // Mirrors renamingId for handlers: Enter unmounts the input, and that blur must not save a second time.
  const renamingRef = useRef<string | null>(null);
  // Which store holds pins and visits: true once the account's job_nav has been read, false when migration
  // 0009 is missing (this device keeps them, as before), null until the first read.
  const navMode = useRef<boolean | null>(null);
  // Visits opened before navMode was known. They go to the account with the first read, or to this device's log.
  const pendingOpens = useRef<Visits>({});
  // Bumped by every write to job_nav, and counted while in flight: a read that overlaps a write can't put back older state.
  const navWrites = useRef(0);
  const navInFlight = useRef(0);
  // The job a click just recorded, so the path change that click causes doesn't record it again.
  const clickedId = useRef<string | null>(null);
  // The scrolling part of the nav (everything but the header and the profile), its content, and whether more of it is
  // below the fold: the fade above the profile shows only then.
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [fadeBelow, setFadeBelow] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    const inner = contentRef.current;
    if (!el || !inner) return;
    const check = () => setFadeBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 1);
    // While the list scrolls, its rows take no hover (globals.css keys on data-scrolling). This is DOM state, not React
    // state, so a scroll doesn't re-render the sidebar.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopScrolling = () => {
      clearTimeout(timer);
      timer = undefined;
      el.removeAttribute("data-scrolling");
    };
    const onScroll = () => {
      check();
      el.setAttribute("data-scrolling", "");
      clearTimeout(timer);
      timer = setTimeout(stopScrolling, 150);
    };
    // A pointermove ends the suppression early. Browsers also send a move with no movement after a scroll, to refresh
    // hover; that one is ignored, or the stale hover would come straight back.
    const onMove = (e: PointerEvent) => {
      if (el.hasAttribute("data-scrolling") && (e.movementX || e.movementY)) stopScrolling();
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    ro.observe(inner);
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      stopScrolling();
    };
  }, []);

  // The Jobs list's collapse, from this device's storage (read after mount; storage can be blocked, then it stays open).
  useEffect(() => {
    try {
      setJobsCollapsed(localStorage.getItem(JOBS_COLLAPSED_KEY) === "1");
    } catch {
      // Storage is unavailable: the list stays open.
    }
  }, []);

  function toggleJobs() {
    const next = !jobsCollapsed;
    setJobsCollapsed(next);
    try {
      localStorage.setItem(JOBS_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // Storage is unavailable: the choice lasts until the page is left.
    }
  }

  // Load this device's visits and pins (storage is not read during render: the server has none).
  useEffect(() => {
    setVisits(readVisits());
    setPins(readPins());
  }, []);

  /** Records a job opened: on the account when it is in use (the server's clock), else on this device. */
  const recordOpen = useCallback(
    (id: string) => {
      const now = new Date().toISOString();
      if (navMode.current === false) {
        setVisits(recordVisit(id, now));
        return;
      }
      setVisits((cur) => ({ ...cur, [id]: now }));
      if (navMode.current === null) {
        pendingOpens.current[id] = now;
        return;
      }
      navWrites.current++;
      navInFlight.current++;
      const send = async () => {
        try {
          const { data, error } = await supabase.rpc("record_job_visit", { p_job: id });
          if (error) return console.warn("Sidebar: recording the visit failed:", error.message);
          // The server's time replaces ours, so every device sorts the job the same way.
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
    if (!m) return;
    const id = decodeURIComponent(m[1]);
    if (skip !== id) recordOpen(id);
  }, [path, recordOpen]);

  // Re-read on navigation and when the window comes back, so new, renamed, pinned and visited jobs show up on
  // every device. The jobs and the account's visits and pins are read together.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const quiet = navInFlight.current === 0;
      const writes = navWrites.current;
      const [jobsRes, navRes] = await Promise.all([
        supabase.from("jobs").select(NAV_JOB_COLS).order("created_at", { ascending: false }),
        supabase.from("job_nav").select("job_id, visited_at, pinned_at"),
      ]);
      if (!alive) return;
      if (jobsRes.error) return console.warn("Sidebar: loading jobs failed:", jobsRes.error.message);
      const list = ((jobsRes.data ?? []) as unknown as Record<string, unknown>[]).map(navJob);
      // The jobs go on screen together with the account's pins and visits, so the Pinned section doesn't pop in
      // above the recent list a moment later (and push it down).
      const showJobs = () => {
        setJobs(list);
        setLoaded(true);
      };

      if (navRes.error) {
        if (!isMissingRelation(navRes.error)) return console.warn("Sidebar: loading the job order failed:", navRes.error.message);
        // Migration 0009 isn't run yet: visits and pins stay on this device, as before.
        if (navMode.current !== false) console.info("Sidebar: pins and visit order stay on this device until migration 0009 is run.");
        navMode.current = false;
        showJobs();
        const pending = pendingOpens.current;
        pendingOpens.current = {};
        if (Object.keys(pending).length) {
          let log = readVisits();
          for (const [id, at] of Object.entries(pending)) log = withVisit(log, id, at);
          saveVisits(log);
        }
        return;
      }

      navMode.current = true;
      let rows = (navRes.data ?? []) as NavRow[];
      // This device's own data (from before the account kept it) goes up once, then its keys are removed.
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
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
    };
  }, [supabase, path]);

  /** Opening a job records the visit; the list order does not change. */
  function openJob(id: string) {
    clickedId.current = id;
    recordOpen(id);
  }

  /** Pin or unpin: the list changes at once, and the account is told in the background. */
  function togglePin(id: string) {
    const pin = !pins.includes(id);
    const next = pin ? withPin(pins, id) : withoutPin(pins, id);
    setPins(next);
    if (navMode.current !== true) {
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
        // Put the list back the way it was (an unpin that failed goes back to the top of the pins).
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

  /** Enter or blur saves (value given), Escape cancels (null). Empty titles cancel too. */
  function endRename(id: string, value: string | null) {
    if (renamingRef.current !== id) return;
    renamingRef.current = null;
    setRenamingId(null);
    const title = value?.trim() ?? "";
    const was = jobs.find((j) => j.id === id);
    if (!title || !was || title === was.title) return;
    void renameJob(id, title, was.title);
  }

  async function renameJob(id: string, title: string, was: string) {
    const show = (t: string, updatedAt?: string) =>
      setJobs((cur) => cur.map((j) => (j.id === id ? { ...j, title: t, updated_at: updatedAt ?? j.updated_at } : j)));
    show(title);
    const { data, error } = await supabase.from("jobs").update({ title }).eq("id", id).select("id, updated_at").single();
    if (error || !data) {
      console.warn("Sidebar: renaming the job failed:", error?.message);
      show(was);
      return;
    }
    show(title, String(data.updated_at));
    window.dispatchEvent(new CustomEvent("jawb:job-renamed", { detail: { id, title } }));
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
    if (navMode.current !== true) {
      savePins(withoutPin(readPins(), j.id));
      saveVisits(withoutVisit(readVisits(), j.id));
    }
    window.dispatchEvent(new CustomEvent("jawb:jobs-changed", { detail: { id: j.id } }));
    if (path === `/jobs/${j.id}`) router.push("/");
  }

  const actions: RowActions = { open: openJob, pin: togglePin, rename: startRename, endRename, remove: deleteJob };

  const { pinned, recent } = sidebarJobs(jobs, pins);
  const pinnedIds = new Set(pins);

  /** A nav row: icon, then its label. */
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
    <h2 className="overflow-hidden whitespace-nowrap px-2 pt-1 pb-0.5 text-[13px] font-medium text-muted">{text}</h2>
  );

  return (
    <>
      <nav
        aria-label="Workspace"
        className={`relative flex flex-col gap-4 overflow-hidden px-3 pb-3 pt-[var(--bar-top)] text-[14px] ${peek ? "h-full w-full" : "h-dvh w-[var(--sidebar-w)]"}`}
      >
        {peek ? (
          <>
            {/* The peek's toggle sits exactly over the collapsed expand button (window --toggle-left, --toggle-top), which the pointer is on. */}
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
          <div className="-mb-px flex h-[var(--bar-h)] shrink-0 items-center">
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
          ref={scrollRef}
          tabIndex={0}
          role="region"
          aria-label="Sidebar contents"
          className={`sidebar-scroll -mr-3 min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${fadeBelow ? "sidebar-scroll-fade" : ""}`}
        >
          <div ref={contentRef} className="flex flex-col gap-4">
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
              {loaded && recent.length > 0 && (
                <section>
                  <h2 className="overflow-hidden whitespace-nowrap px-2 pt-1 pb-0.5 text-[13px] font-medium text-muted">
                    <button
                      type="button"
                      onClick={toggleJobs}
                      aria-expanded={!jobsCollapsed}
                      aria-controls={jobsListId}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md hover:text-fg"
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
                    {recent.map(row)}
                  </ul>
                </section>
              )}
            </div>
          </div>
        </div>

        {/* The profile sits below the scrolling list (never under it) and is never faded: the list itself fades out
            above it (a mask on the list, so it works on the rail's grey and the peek's glass alike). */}
        <div className="relative space-y-3">
          <UsageMeter />
          {/* The profile: a picture (or initial) and the name. Opens Account and Sign out, words only. */}
          <Menu
            portal
            buttonClassName={`${ROW} ${ROW_IDLE} cursor-pointer overflow-hidden aria-expanded:bg-fg/[0.06] ${
              path.startsWith("/account") ? "bg-fg/[0.05]" : ""
            }`}
            label={
              <>
                <Avatar name={account?.name ?? ""} url={account?.avatarUrl ?? null} />
                <FadeText text={account?.name ?? "Account"} className="flex-1 text-left font-medium text-fg" />
              </>
            }
          >
            <MenuItem onSelect={() => router.push("/account")}>Account</MenuItem>
            <MenuItem onSelect={() => void signOut()}>Sign out</MenuItem>
          </Menu>
        </div>
      </nav>
    {/* The rail's drag handle (not in the peek): it straddles the rail's right edge, outside the nav's clip. */}
    {!peek && <SidebarResizeHandle />}
    <SearchJobsModal open={searchOpen} onClose={() => setSearchOpen(false)} jobs={jobs} onOpen={openJob} />
    </>
  );
}

/** The profile picture: the account's own when it has one, otherwise a circle with the name's first letter. */
function Avatar({ name, url }: { name: string; url: string | null }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- a small remote avatar; no image optimisation needed
    return <img src={url} alt="" referrerPolicy="no-referrer" className="h-6 w-6 shrink-0 rounded-full object-cover" />;
  }
  return (
    <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-fg/[0.12] text-[11px] font-semibold uppercase text-fg">
      {name.trim().charAt(0) || "?"}
    </span>
  );
}
