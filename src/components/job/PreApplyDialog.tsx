"use client";

import { useEffect, useId, useRef, useState } from "react";
import { applyPreApplyFix, preApplyIssues, type PreApplyIssue } from "@/lib/preApplyCheck";
import type { Resume } from "@/lib/types";
import { useFocusTrap } from "@/lib/useFocusTrap";

export function PreApplyDialog({
  issues, copy, onDone,
}: {
  issues: PreApplyIssue[];
  copy: Resume;
  onDone: (result: Resume | null) => void;
}) {
  const [working, setWorking] = useState(copy);
  const [list, setList] = useState(issues);
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && doneRef.current(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function fix(issue: PreApplyIssue) {
    const next = applyPreApplyFix(working, issue);
    setWorking(next);
    setList(preApplyIssues(next));
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:items-center"
      onClick={(e) => e.target === e.currentTarget && onDone(null)}
    >
      <div ref={panel} className="w-full max-w-md space-y-4 rounded-xl border border-border bg-bg p-5 shadow-xl">
        <h2 id={titleId} className="font-semibold">Before you mark it applied</h2>

        <ul className="space-y-2">
          {list.map((issue, i) => (
            <li key={`${issue.paragraph_id}-${issue.kind}-${i}`} className="flex items-start justify-between gap-3 text-sm">
              <span>{issue.message}</span>
              {issue.fix && (
                <button type="button" className="btn btn-sm shrink-0 min-h-10 sm:min-h-0" onClick={() => fix(issue)}>
                  Fix
                </button>
              )}
            </li>
          ))}
        </ul>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-sm min-h-10 sm:min-h-0" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-primary min-h-10 sm:min-h-0" onClick={() => onDone(working)}>
            {list.length > 0 ? "Mark applied anyway" : "Mark applied"}
          </button>
        </div>
      </div>
    </div>
  );
}
