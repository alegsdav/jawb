"use client";

import { daysUntil, localToday, shortDate } from "@/lib/dates";

export type Urgency = "overdue" | "soon" | null;

export function deadlineUrgency(deadline: string | null, status: string, today = localToday()): Urgency {
  if (!deadline || status !== "to_apply") return null;
  const d = daysUntil(deadline, today);
  return d < 0 ? "overdue" : d <= 3 ? "soon" : null;
}

export function isClosingSoon(deadline: string | null, status: string, today = localToday()) {
  if (!deadline || status !== "to_apply") return false;
  const d = daysUntil(deadline, today);
  return d >= 0 && d <= 7;
}

function flagText(deadline: string, today: string) {
  const d = daysUntil(deadline, today);
  if (d < 0) return d === -1 ? "Overdue · yesterday" : `Overdue · ${-d} days`;
  return d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due in ${d} days`;
}

export function DeadlineField({
  value, status, onChange, today = localToday(), compact = false,
}: {
  value: string | null;
  status: string;
  onChange: (v: string | null) => void;
  today?: string;
  compact?: boolean;
}) {
  const urgency = deadlineUrgency(value, status, today);
  if (compact && status !== "to_apply") {
    return value ? <span className="text-xs text-muted">Deadline {shortDate(value)}</span> : null;
  }
  return (
    <div className={compact ? "flex flex-wrap items-center gap-x-2 gap-y-1" : "flex flex-col items-start gap-0.5"}>
      <label className="inline-flex items-center gap-1.5">
        {compact && <span className="text-xs text-muted">Deadline</span>}
        <input
          type="date"
          aria-label="Application deadline"
          className={`ghost-input text-xs ${compact ? "border-border" : ""} ${urgency === "overdue" ? "text-bad" : urgency === "soon" ? "text-ok" : ""}`}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      </label>
      {urgency && value && (
        <span
          className={`whitespace-nowrap text-xs font-medium ${urgency === "overdue" ? "text-bad" : "text-ok"}`}
        >
          {flagText(value, today)}
        </span>
      )}
    </div>
  );
}
