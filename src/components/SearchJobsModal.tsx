"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { recentJobs, searchJobs, type NavJob } from "@/lib/jobNav";
import { jobLabel } from "@/lib/jobLabel";
import { STATUSES, type JobStatus } from "@/lib/types";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { SearchIcon } from "./icons";

const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.value, s.label])) as Record<JobStatus, string>;

/** How many matches a query shows. */
const MAX_RESULTS = 50;

type Props = {
  open: boolean;
  onClose: () => void;
  /** All the user's jobs. */
  jobs: NavJob[];
  /** Called with a job id when the user picks a job. The modal calls onClose itself after onOpen. */
  onOpen: (id: string) => void;
};

/**
 * "Search jobs": a dark float over the page, opened from the sidebar. With no query it lists every job, newest
 * created first, under "Recent"; with one it lists the matches under "Results". Arrow keys move a highlight, Enter
 * opens it, Escape or a click on the dim backdrop closes it. Portalled to document.body, so it sits over the sidebar.
 */
export function SearchJobsModal({ open, onClose, jobs, onOpen }: Props): ReactNode {
  // Mounted only while open, so each opening starts with an empty query and the first row highlighted.
  if (!open || typeof document === "undefined") return null;
  return createPortal(<SearchPanel jobs={jobs} onClose={onClose} onOpen={onOpen} />, document.body);
}

function SearchPanel({ jobs, onClose, onOpen }: Omit<Props, "open">) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [entered, setEntered] = useState(false);
  // Read before the input takes focus (its autoFocus runs at commit), so close can hand focus back to it.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const listId = `${baseId}-list`;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  useFocusTrap(panel);

  const trimmed = query.trim();
  const shown = trimmed ? searchJobs(jobs, trimmed, MAX_RESULTS) : recentJobs(jobs);
  const current = shown.length ? Math.min(active, shown.length - 1) : -1;

  // Close and give focus back to whatever had it before the modal opened. (Not an unmount effect: StrictMode's
  // dev remount would run it right after opening and pull focus out of the input.)
  const close = useCallback(() => {
    onClose();
    opener?.focus?.({ preventScroll: true });
  }, [onClose, opener]);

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

  function pick(job: NavJob) {
    onOpen(job.id);
    close();
  }

  function onInputKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!shown.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + shown.length) % shown.length); // wraps at both ends
    } else if (e.key === "Enter") {
      const job = shown[current];
      if (!job) return;
      e.preventDefault();
      pick(job);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/20"
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Search jobs"
        className={`float-dark fixed left-1/2 top-[15vh] flex max-h-[60vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden transition duration-[120ms] ease-out motion-reduce:transition-none ${
          entered ? "scale-100 opacity-100" : "scale-[0.98] opacity-0"
        }`}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[rgb(255_255_255/0.08)] px-4 py-3">
          <SearchIcon className="float-muted h-4 w-4 shrink-0" />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded={shown.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current >= 0 ? optionId(current) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search jobs"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKey}
            // Inline, so it beats the global :focus-visible ring (unlayered CSS wins over the outline-none utility).
            style={{ outline: "none" }}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-[#f4f4f5] outline-none placeholder:text-[#a1a1a6]"
          />
        </div>

        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {jobs.length === 0 ? (
            <p className="float-muted px-2 py-6 text-center text-[13px]">No jobs yet.</p>
          ) : shown.length === 0 ? (
            <p className="float-muted px-2 py-6 text-center text-[13px]">No jobs match.</p>
          ) : (
            <>
              <div id={headingId} className="float-muted px-2 pb-1 pt-2 text-[12px]">
                {trimmed ? "Results" : "Recent"}
              </div>
              <div id={listId} role="listbox" aria-labelledby={headingId} className="flex flex-col gap-0.5">
                {shown.map((j, i) => {
                  const selected = i === current;
                  return (
                    <button
                      key={j.id}
                      id={optionId(i)}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-idx={i}
                      tabIndex={-1}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => pick(j)}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-[#e9e9ea] ${
                        selected ? "bg-[rgb(255_255_255/0.09)]" : ""
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{jobLabel(j)}</span>
                      <span className="float-muted shrink-0 text-[12px]">{STATUS_LABEL[j.status]}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
