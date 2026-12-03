import type { Fit, JobStatus } from "./types";
import { fitOf } from "./fit";

export type NavJob = {
  id: string;
  title: string;
  company: string;
  location: string;
  status: JobStatus;
  updated_at: string;
  created_at: string;
  fit: Fit | null;
};

export const NAV_JOB_COLS = "id, title, company, location, status, updated_at, created_at, fit:analysis->>fit, fit_score:analysis->fit_score";

/** A row from NAV_JOB_COLS as a NavJob (old analyses only have a 0-100 fit_score). */
export function navJob(row: Record<string, unknown>): NavJob {
  const fitRaw = typeof row.fit === "string" ? row.fit : undefined;
  const score = typeof row.fit_score === "number" ? row.fit_score : undefined;
  return {
    id: String(row.id ?? ""),
    title: String(row.title ?? ""),
    company: String(row.company ?? ""),
    location: String(row.location ?? ""),
    status: (row.status as JobStatus) ?? "to_apply",
    updated_at: String(row.updated_at ?? ""),
    created_at: String(row.created_at ?? ""),
    fit: fitRaw || score !== undefined ? fitOf({ fit: fitRaw as Fit | undefined, fit_score: score }) : null,
  };
}

// Both live in localStorage, so they are per browser, not per account. Storage can be blocked, so every

export const VISITS_KEY = "jawb_job_visits";
export const PINS_KEY = "jawb_pinned_jobs";
export const MAX_VISITS = 50;

export type Visits = Record<string, string>;

export function readVisits(): Visits {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(VISITS_KEY) ?? "null");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Visits) : {};
  } catch {
    return {};
  }
}

export function saveVisits(visits: Visits): void {
  try {
    localStorage.setItem(VISITS_KEY, JSON.stringify(visits));
  } catch {
  }
}

export function withVisit(visits: Visits, id: string, now = new Date().toISOString()): Visits {
  const newest = Object.entries({ ...visits, [id]: now })
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, MAX_VISITS);
  return Object.fromEntries(newest);
}

export function withoutVisit(visits: Visits, id: string): Visits {
  const next = { ...visits };
  delete next[id];
  return next;
}

export function recordVisit(id: string, now?: string): Visits {
  const next = withVisit(readVisits(), id, now);
  saveVisits(next);
  return next;
}

export function localNavPresent(): boolean {
  try {
    return localStorage.getItem(VISITS_KEY) !== null || localStorage.getItem(PINS_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearLocalNav(): void {
  try {
    localStorage.removeItem(VISITS_KEY);
    localStorage.removeItem(PINS_KEY);
  } catch {
  }
}

export type NavRow = { job_id: string; visited_at: string | null; pinned_at: string | null };

export function navStateFromRows(rows: NavRow[]): { visits: Visits; pins: string[] } {
  const visits: Visits = {};
  const pinned: { id: string; at: number }[] = [];
  for (const r of rows) {
    const seen = Date.parse(r.visited_at ?? "");
    if (!Number.isNaN(seen)) visits[r.job_id] = new Date(seen).toISOString();
    const at = Date.parse(r.pinned_at ?? "");
    if (r.pinned_at && !Number.isNaN(at)) pinned.push({ id: r.job_id, at });
  }
  return { visits, pins: pinned.sort((a, b) => b.at - a.at).map((p) => p.id) };
}

export function visitsToUpload(local: Visits, account: Visits, jobIds: string[]): { job_id: string; visited_at: string }[] {
  const ids = new Set(jobIds);
  const time = (iso: string | undefined) => Date.parse(iso ?? "") || 0;
  return Object.entries(local)
    .filter(([id, at]) => ids.has(id) && time(at) > time(account[id]))
    .map(([job_id, visited_at]) => ({ job_id, visited_at }));
}

export function readPins(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PINS_KEY) ?? "null");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function savePins(pins: string[]): void {
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pins));
  } catch {
  }
}

export const withPin = (pins: string[], id: string): string[] => [id, ...pins.filter((p) => p !== id)];

export const withoutPin = (pins: string[], id: string): string[] => pins.filter((p) => p !== id);

/** Newest created first; the id breaks ties, so the order never changes (not on visits, saves or renames). */
const newestCreated = (a: NavJob, b: NavJob) =>
  (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || a.id.localeCompare(b.id);

export const recentJobs = (jobs: NavJob[]): NavJob[] => [...jobs].sort(newestCreated);

export function searchJobs(jobs: NavJob[], query: string, n = 20): NavJob[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return recentJobs(jobs)
    .filter((j) => {
      const hay = `${j.title} ${j.company} ${j.location}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .slice(0, n);
}

export function sidebarJobs(jobs: NavJob[], pins: string[]): { pinned: NavJob[]; recent: NavJob[] } {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const pinned = pins.map((id) => byId.get(id)).filter((j): j is NavJob => !!j);
  const pinnedIds = new Set(pinned.map((j) => j.id));
  return { pinned, recent: recentJobs(jobs.filter((j) => !pinnedIds.has(j.id))) };
}
