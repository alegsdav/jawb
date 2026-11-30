"use client";

import { useEffect, useState } from "react";
import { API_CALLED_EVENT, getApi } from "@/lib/api";
import { MIGRATION_HINT } from "@/lib/db";
import type { UsageSummary } from "@/lib/tutor/api-contract";

export type Usage = UsageSummary;

/** Time of day a limit frees up, in the viewer's time zone ("3:40 PM"). */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The student's AI usage, refreshed on focus and after every API call. Null until the first load. */
export function useUsage(): Usage | null {
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      if (timer) clearTimeout(timer);
      // A moment after the call, so the finished row is counted.
      timer = setTimeout(async () => {
        const { data } = await getApi<Usage>("/api/usage");
        if (alive && data) setUsage(data);
      }, 300);
    };
    load();
    window.addEventListener(API_CALLED_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener(API_CALLED_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);
  return usage;
}

/** One line of the breakdown: "Analyses 7 of 10 today", and when a full bucket frees up (or null). */
export type UsageLine = { key: string; text: string; resetsAt: string | null };

/**
 * The usage breakdown, one line per bucket, used of limit. A bucket with limit 0 means that AI is off for the
 * student, so the line says so. The tutor line is left out until migration 0013 is run.
 */
export function usageLines(usage: Usage): UsageLine[] {
  if (!usage.available) return [];
  const { heavy, light, tutor } = usage;
  const lines: UsageLine[] = [
    heavy.limit
      ? { key: "heavy", text: `Analyses ${heavy.used} of ${heavy.limit} today`, resetsAt: heavy.resetAt }
      : { key: "heavy", text: "Analyses are off for your account", resetsAt: null },
    light.limit
      ? { key: "light", text: `Quick actions ${light.used} of ${light.limit} this hour`, resetsAt: light.resetAt }
      : { key: "light", text: "Quick actions are off for your account", resetsAt: null },
  ];
  if (tutor) {
    const { hour, day } = tutor;
    lines.push(
      hour.limit
        ? {
            key: "tutor",
            text: `Tutor messages ${hour.used} of ${hour.limit} this hour · ${day.used} of ${day.limit} today`,
            resetsAt: hour.resetAt ?? day.resetAt,
          }
        : { key: "tutor", text: "Tutor messages are off for your account", resetsAt: null },
    );
  }
  return lines;
}

/**
 * The usage breakdown at the bottom of the profile popup (spec §1.6): plain text rows, not menu items, so the
 * arrow keys skip them. Labelled as its own group for screen readers. Renders nothing until usage loads or
 * without migration 0004.
 */
export function UsageBreakdown({ usage }: { usage: Usage | null }) {
  if (!usage?.available) return null;
  return (
    <div role="group" aria-label="AI usage" className="w-64 max-w-full space-y-1 px-3 pb-2 pt-1 text-[12px] leading-snug float-muted">
      {usageLines(usage).map((l) => (
        <div role="none" key={l.key}>
          {l.text}
          {l.resetsAt && <> · resets {clock(l.resetsAt)}</>}
        </div>
      ))}
    </div>
  );
}

/** The Account page's card: every bucket, in the same words as the profile popup. */
export function UsageCard() {
  const usage = useUsage();
  return (
    <section className="space-y-2" aria-labelledby="usage-heading">
      <h2 id="usage-heading" className="font-semibold">AI usage</h2>
      {!usage ? (
        // Blank space the height of the loaded lines (text-sm = 20px), so the page doesn't shift when usage arrives.
        <>
          <div aria-hidden className="h-5" />
          <div aria-hidden className="h-5" />
        </>
      ) : !usage.available ? (
        <p className="text-sm text-muted">{MIGRATION_HINT} Until then there are no AI limits.</p>
      ) : (
        usageLines(usage).map((l) => (
          <p key={l.key} className="text-sm">
            {l.text}
            {l.resetsAt && <> · resets {clock(l.resetsAt)}</>}
          </p>
        ))
      )}
    </section>
  );
}
