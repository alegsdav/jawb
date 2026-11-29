"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { recentJobs, searchJobs, type NavJob } from "@/lib/jobNav";
import { jobLabel } from "@/lib/jobLabel";
import { STATUSES, type JobStatus } from "@/lib/types";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { BriefcaseIcon, CloseIcon, DocIcon, PlusIcon } from "./icons";

const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.value, s.label])) as Record<JobStatus, string>;

/** How many job rows the dialog shows (recents or matches), so it never needs to scroll. */
const MAX_JOBS = 8;
/** A job row's height (h-9), used to work out how many rows fit on a short screen. */
const ROW_H = 36;
/** Space kept clear below the dialog. */
const BOTTOM_GAP = 16;

/** The fixed actions listed under "Actions". Each is hidden while a query doesn't match its label. */
const ACTIONS: { label: string; path: string; icon: ComponentType<{ className?: string }> }[] = [
  { label: "Add job", path: "/", icon: PlusIcon },
  { label: "Master resume", path: "/resume", icon: DocIcon },
];

type Props = {
  open: boolean;
  onClose: () => void;
  /** All the user's jobs. */
  jobs: NavJob[];
  /** Called with a job id when the user picks a job. The modal calls onClose itself after onOpen. */
  onOpen: (id: string) => void;
};

/**
 * "Search jobs": a command-palette style dialog over a dimmed page, opened from the sidebar. A search field with a
 * close button sits in the header. The body lists up to 8 jobs (under "Recents" with no query, "Results" with one),
 * then the "Actions" (Add job, Master resume), filtered by the query too. Arrow keys move one highlight through all
 * the rows, Enter runs the highlighted one, a click or hover picks a row, and Escape, the X or a click on the dim
 * backdrop closes it. A key-hint footer sits at the bottom. The panel never scrolls: its content is capped to fit.
 * Portalled to document.body, so it sits over the sidebar.
 */
export function SearchJobsModal({ open, onClose, jobs, onOpen }: Props): ReactNode {
  // Mounted only while open, so each opening starts with an empty query and the first row highlighted.
  if (!open || typeof document === "undefined") return null;
  return createPortal(<SearchPanel jobs={jobs} onClose={onClose} onOpen={onOpen} />, document.body);
}

type Item = {
  key: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown muted on the right (a job's status). */
  status?: string;
  onPick: () => void;
};

function SearchPanel({ jobs, onClose, onOpen }: Omit<Props, "open">) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [entered, setEntered] = useState(false);
  // How many job rows fit on screen: 8, fewer on a short window (the dialog never scrolls). Measured below.
  const [fit, setFit] = useState(MAX_JOBS);
  // Read before the input takes focus (its autoFocus runs at commit), so close can hand focus back to it.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const jobsHeadingId = `${baseId}-jobs`;
  const actionsHeadingId = `${baseId}-actions`;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  useFocusTrap(panel);

  const trimmed = query.trim();
  const shownJobs = trimmed ? searchJobs(jobs, trimmed, fit) : recentJobs(jobs).slice(0, fit);
  const shownActions = ACTIONS.filter((a) => !trimmed || a.label.toLowerCase().includes(trimmed.toLowerCase()));

  // Fit the job rows to the window: everything but the rows (header, labels, actions, footer) is measured as the
  // dialog's height minus the rows shown, and the rows get what is left between the dialog's top and the window's
  // bottom. At least one row always shows. Re-measured on resize and whenever the content changes.
  const rowCount = shownJobs.length;
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const measure = () => {
      const rest = el.offsetHeight - rowCount * ROW_H;
      const room = window.innerHeight - el.offsetTop - BOTTOM_GAP - rest;
      setFit(Math.max(1, Math.min(MAX_JOBS, Math.floor(room / ROW_H))));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [rowCount, trimmed]);

  // Close and give focus back to whatever had it before the modal opened. (Not an unmount effect: StrictMode's
  // dev remount would run it right after opening and pull focus out of the input.)
  const close = useCallback(() => {
    onClose();
    opener?.focus?.({ preventScroll: true });
  }, [onClose, opener]);

  function pick(job: NavJob) {
    onOpen(job.id);
    close();
  }

  // Jobs first, then actions: one flat list for the arrow keys and the highlight.
  const items: Item[] = [
    ...shownJobs.map((j) => ({
      key: j.id,
      label: jobLabel(j),
      icon: BriefcaseIcon,
      status: STATUS_LABEL[j.status],
      onPick: () => pick(j),
    })),
    ...shownActions.map((a) => ({
      key: a.path,
      label: a.label,
      icon: a.icon,
      onPick: () => {
        router.push(a.path);
        close();
      },
    })),
  ];
  const current = items.length ? Math.min(active, items.length - 1) : -1;

  // Escape closes, wherever focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  // Fade and scale in on the next frame (the CSS transition is off under reduced motion).
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Keep the highlighted row on screen while the arrow keys move it.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-idx="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  function onInputKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + items.length) % items.length); // wraps at both ends
    } else if (e.key === "Enter") {
      const item = items[current];
      if (!item) return;
      e.preventDefault();
      item.onPick();
    }
  }

  function renderRow(item: Item, idx: number) {
    const selected = idx === current;
    const Icon = item.icon;
    return (
      <button
        key={item.key}
        id={optionId(idx)}
        type="button"
        role="option"
        aria-selected={selected}
        data-idx={idx}
        tabIndex={-1}
        onMouseEnter={() => setActive(idx)}
        onClick={item.onPick}
        className={`flex h-9 w-full items-center gap-3 rounded-lg px-3.5 text-left text-[14px] text-[#e9e9ea] ${
          selected ? "bg-[rgb(255_255_255/0.09)]" : ""
        }`}
      >
        <Icon className="float-muted h-[18px] w-[18px] shrink-0" />
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {item.status && <span className="float-muted shrink-0 text-[12px]">{item.status}</span>}
        {selected && <span className="float-muted shrink-0 text-[13px]" aria-hidden>↵</span>}
      </button>
    );
  }

  const jobRows = items.slice(0, shownJobs.length);
  const actionRows = items.slice(shownJobs.length);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50"
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Search jobs"
        style={{ borderRadius: 16 }}
        className={`float-dark fixed left-1/2 top-[20vh] flex w-[min(672px,calc(100vw-32px))] -translate-x-1/2 flex-col transition duration-[120ms] ease-out motion-reduce:transition-none ${
          entered ? "scale-100 opacity-100" : "scale-[0.98] opacity-0"
        }`}
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-[rgb(255_255_255/0.08)] px-6 pt-5 pb-4">
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current >= 0 ? optionId(current) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKey}
            // Inline, so it beats the global :focus-visible ring (unlayered CSS wins over the outline-none utility).
            style={{ outline: "none" }}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-[#e9e9ea] outline-none placeholder:text-[#a1a1a6]"
          />
          <button
            type="button"
            aria-label="Close"
            onClick={close}
            className="float-muted flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-[rgb(255_255_255/0.09)]"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="px-2.5 py-3">
          {jobs.length === 0 ? (
            <p className="float-muted px-3.5 py-2 text-[13px]">No jobs yet.</p>
          ) : shownJobs.length === 0 ? (
            <p className="float-muted px-3.5 py-2 text-[13px]">No jobs match.</p>
          ) : null}

          <div ref={list} id={listId} role="listbox" aria-label="Jobs and actions">
            {jobRows.length > 0 && (
              <div role="group" aria-labelledby={jobsHeadingId}>
                <div id={jobsHeadingId} className="float-muted px-3.5 pt-1 pb-2 text-[12.5px]">
                  {trimmed ? "Results" : "Recents"}
                </div>
                {jobRows.map((item, i) => renderRow(item, i))}
              </div>
            )}

            {actionRows.length > 0 && (
              <div role="group" aria-labelledby={actionsHeadingId} className="mt-3">
                <div id={actionsHeadingId} className="float-muted px-3.5 pt-1 pb-2 text-[12.5px]">
                  Actions
                </div>
                {actionRows.map((item, i) => renderRow(item, shownJobs.length + i))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-6 border-t border-[rgb(255_255_255/0.08)] px-6 py-3 text-[12.5px]">
          <KeyHint label="Close" keys={["Esc"]} />
          <KeyHint label="Navigate" keys={["↑", "↓"]} />
          <KeyHint label="Open" keys={["↵"]} />
        </div>
      </div>
    </div>
  );
}

function KeyHint({ label, keys }: { label: string; keys: string[] }) {
  return (
    <span className="float-muted inline-flex items-center text-[12.5px]">
      {label}
      <span className="ml-1.5 inline-flex items-center gap-1">
        {keys.map((k) => (
          <kbd
            key={k}
            className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-[rgb(255_255_255/0.14)] px-1 text-[11px] font-sans text-[#c7c7cc]"
          >
            {k}
          </kbd>
        ))}
      </span>
    </span>
  );
}
