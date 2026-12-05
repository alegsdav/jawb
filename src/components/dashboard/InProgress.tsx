"use client";

import Link from "next/link";
import type { Job } from "@/lib/types";
import { shortDate } from "@/lib/dates";
import { inProgress, sortInProgress } from "@/lib/progress";
import { deadlineUrgency } from "../DeadlineField";

export function InProgress({ jobs, today, loading }: { jobs: Job[]; today: string; loading: boolean }) {
  const list = sortInProgress(inProgress(jobs), "deadline");
  return (
    <section className="space-y-2" aria-labelledby="in-progress-heading">
      <div className="flex items-center gap-2">
        <h2 id="in-progress-heading" className="text-[15px] font-semibold">In progress</h2>
        <span className="text-xs font-medium text-muted">{list.length}</span>
      </div>
      {loading ? null : !list.length ? (
        <p className="text-[13px] text-muted">Nothing in progress. Add a job to start tailoring your resume for it.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.map((j) => {
            const urgency = deadlineUrgency(j.deadline, j.status, today);
            return (
              <li key={j.id}>
                <Link href={`/jobs/${j.id}`} className="block py-2.5 hover:bg-surface-2/60 rounded-md">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{j.title || "Untitled role"}</div>
                    <p className="text-[13px] text-muted truncate">
                      {j.company || "—"}
                      {j.deadline && (
                        <span className={urgency ? (urgency === "overdue" ? "text-bad" : "text-ok font-medium") : ""}>
                          {" · "}Deadline {shortDate(j.deadline)}
                        </span>
                      )}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
