"use client";

import { STATUSES, type JobStatus } from "@/lib/types";

export const STATUS_DOT: Record<JobStatus, string> = {
  to_apply: "var(--dot-grey)",
  applied: "var(--dot-blue)",
  interview: "var(--dot-orange)",
  offer: "var(--dot-green)",
  rejected: "var(--dot-red)",
  skipped: "var(--dot-grey)",
};

export function StatusSelect({ value, onChange }: { value: JobStatus; onChange: (s: JobStatus) => void }) {
  return (
    <span className="relative inline-flex items-center">
      <span aria-hidden className="pointer-events-none absolute left-2.5 h-2 w-2 rounded-full" style={{ background: STATUS_DOT[value] }} />
      <select
        aria-label="Status"
        className="input rounded-full border-transparent bg-transparent py-1 pl-6 pr-1 text-xs font-medium hover:bg-surface-2"
        value={value}
        onChange={(e) => onChange(e.target.value as JobStatus)}
      >
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>{s.label}</option>
        ))}
      </select>
    </span>
  );
}
