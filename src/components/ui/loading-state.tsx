"use client";

import { useEffect, useState } from "react";
import { elapsedSeconds, formatElapsed } from "@/lib/elapsed";

function useElapsed(since?: number): string {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return formatElapsed(elapsedSeconds(since ?? mountedAt, now));
}

export type LoadingStateProps = {
  label?: string;
  className?: string;
  since?: number;
};

export function LoadingState({ label = "Churning", className, since }: LoadingStateProps) {
  const elapsed = useElapsed(since);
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
