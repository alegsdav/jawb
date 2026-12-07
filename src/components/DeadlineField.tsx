"use client";

import { useRef } from "react";
import { daysUntil, deadlineLabel, localToday } from "@/lib/dates";
import { CalendarIcon } from "@/components/icons";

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

export function DeadlineButton({
  value, status, onChange, today = localToday(),
}: {
  value: string | null;
  status: string;
  onChange: (v: string | null) => void;
  today?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const urgency = deadlineUrgency(value, status, today);
  const tone = urgency === "overdue" ? "text-bad" : urgency === "soon" ? "text-ok" : "";

  const openPicker = () => {
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        input.focus();
        input.click();
        return;
      }
    }
    input.focus();
    input.click();
  };

  return (
    <span className="relative inline-flex items-center gap-0.5">
      <button
        type="button"
        aria-label="Application deadline"
        onClick={openPicker}
        className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg ${tone}`}
      >
        <CalendarIcon className="shrink-0" />
        <span className="whitespace-nowrap">{deadlineLabel(value, today)}</span>
      </button>
      <input
        ref={inputRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        className="sr-only"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      />
      {value && urgency && (
        <span className={`whitespace-nowrap px-1 font-medium ${tone}`}>{flagText(value, today)}</span>
      )}
      {value && (
        <button
          type="button"
          aria-label="Clear deadline"
          onClick={() => onChange(null)}
          className="rounded-md px-1 leading-none hover:bg-surface-2 hover:text-fg"
        >
          ×
        </button>
      )}
    </span>
  );
}
