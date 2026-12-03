"use client";

import type { ReactNode } from "react";
import type { UsageSummary } from "@/lib/tutor/api-contract";
import { ringLabel, ringState } from "@/lib/usageRing";

const RADIUS = 13.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function UsageRing({ usage, children }: { usage: UsageSummary | null; children: ReactNode }) {
  const state = ringState(usage);
  const color = state.tone === "full" ? "var(--bad)" : state.tone === "warn" ? "var(--ok)" : "var(--accent)";
  return (
    <span role="img" aria-label={ringLabel(state)} className="relative grid h-6 w-6 shrink-0 place-items-center">
      {children}
      <svg aria-hidden viewBox="0 0 30 30" className="pointer-events-none absolute -inset-[3px] h-[30px] w-[30px] -rotate-90">
        <circle cx="15" cy="15" r={RADIUS} fill="none" stroke="var(--border)" strokeWidth="1.5" />
        {state.fraction > 0 && (
          <circle
            cx="15"
            cy="15"
            r={RADIUS}
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - state.fraction)}
            className="transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
          />
        )}
      </svg>
    </span>
  );
}
