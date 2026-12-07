"use client";

import { useEffect, useRef, useState } from "react";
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
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (typing) inputRef.current?.focus();
  }, [typing]);
  const urgency = deadlineUrgency(value, status, today);
  const tone = urgency === "overdue" ? "text-bad" : urgency === "soon" ? "text-ok" : "";

  const openPicker = () => {
    const input = inputRef.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      setTyping(true);
    }
  };

  return (
    <span className="relative inline-flex items-center gap-0.5">
      <button
        type="button"
        onClick={openPicker}
        className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-surface-2 hover:text-fg ${tone}`}
      >
        <CalendarIcon className="shrink-0" />
        <span className="whitespace-nowrap">{deadlineLabel(value, today)}</span>
      </button>
      <input
        ref={inputRef}
        type="date"
        tabIndex={typing ? 0 : -1}
        aria-hidden={!typing}
        aria-label="Application deadline"
        className={typing ? "ghost-input border-border text-[13px]" : "sr-only"}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        onBlur={() => setTyping(false)}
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
