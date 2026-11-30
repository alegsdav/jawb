"use client";

import type { ReactNode } from "react";
import type { UsageSummary } from "@/lib/tutor/api-contract";
import { ringLabel, ringState } from "@/lib/usageRing";

const RADIUS = 13.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * A thin ring around the sidebar's profile picture (spec §1.6): it fills toward the AI bucket closest to its limit.
 * Track in the border colour, progress in the accent, amber from 80 per cent, red when full. It sits over the
 * avatar without changing its box, so the profile row keeps its size. The row is the button, so a click on the ring
 * opens the same popup as a click on the row.
 */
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
