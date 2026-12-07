"use client";

import { useRef, useState } from "react";
import { jobName } from "@/lib/jobLabel";
import type { Job } from "@/lib/types";

const UNTITLED = "Untitled role";

export function JobNameField({
  job, onName, onDone,
}: { job: Pick<Job, "name" | "company" | "title">; onName: (name: string | null) => void; onDone: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const start = useRef<string | null>(null);
  const cancel = useRef(false);
  const shown = draft ?? jobName(job);
  const text = "text-sm font-medium";
  return (
    <span className="relative ml-px inline-grid max-w-[min(40vw,28rem)] shrink-0">
      <span aria-hidden className={`invisible max-w-full overflow-hidden whitespace-pre border border-transparent px-1 py-0.5 ${text} max-sm:!text-[16px]`}>
        {shown || UNTITLED}
      </span>
      <input
        aria-label="Job name"
        title={shown}
        placeholder={UNTITLED}
        value={shown}
        onChange={(e) => {
          setDraft(e.target.value);
          onName(e.target.value);
        }}
        onFocus={() => {
          start.current = job.name ?? null;
          cancel.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancel.current = true;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onBlur={() => {
          if (cancel.current) {
            if (draft !== null) onName(start.current);
          } else if (draft !== null && !draft.trim()) onName(null);
          setDraft(null);
          cancel.current = false;
          onDone();
        }}
        className={`ghost-input absolute inset-0 w-full min-w-0 text-ellipsis ${text}`}
      />
    </span>
  );
}
