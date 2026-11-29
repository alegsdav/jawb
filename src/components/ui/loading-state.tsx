"use client";

import { useEffect, useState } from "react";

/*
 * LOADING STATE: a shimmering label with a live elapsed timer, for long-running work. The label gets a trailing "..."
 * and shimmers across the page's muted and foreground tokens (--muted, --fg), so it follows the theme and the sidebar's
 * dark peek. The timer counts whole seconds in mono tabular figures: "0s", "12s", "1m 0s", "1m 5s". Inside a filled
 * button, add `loading-on-fill` so the label takes the button's text colour. Reduced motion stops the shimmer and shows
 * the label as plain muted text; the timer still ticks.
 */

/** @deprecated The pixel-grid variants are gone; the prop is accepted and ignored so existing callers still compile. */
export type LoadingVariant = "Drive" | "Dots" | "Orbit";

/** Whole seconds since mount, ticking once per second: "0s", "59s", then "1m 0s", "1m 5s". */
function useElapsed(): string {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export type LoadingStateProps = {
  /** The text shown before the "...", without an ellipsis: "Analyzing", "Saving a copy". */
  label?: string;
  /** @deprecated Ignored. The grid variants were removed. */
  variant?: LoadingVariant;
  /** Extra classes for the root (it is `w-fit` by default). */
  className?: string;
};

export function LoadingState({ label = "Churning", className }: LoadingStateProps) {
  const elapsed = useElapsed();
  return (
    <span
      role="status"
      aria-live="polite"
      className={["loading-state inline-flex w-fit items-center gap-2.5", className].filter(Boolean).join(" ")}
    >
      <span
        className="loading-label bg-clip-text text-[13px] font-medium text-transparent"
        style={{
          backgroundImage: "linear-gradient(90deg, var(--muted) 35%, var(--fg) 50%, var(--muted) 65%)",
          backgroundSize: "200% 100%",
          animation: "shimmer-text 1.4s linear infinite",
        }}
      >
        {`${label}...`}
      </span>
      <span aria-hidden="true" className="font-mono text-[12px] text-muted tabular-nums">
        {elapsed}
      </span>
    </span>
  );
}

export default LoadingState;
