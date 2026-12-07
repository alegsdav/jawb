"use client";

import type { ReactNode } from "react";
import type { Job } from "@/lib/types";
import { STATUSES } from "@/lib/types";
import { LoadingState } from "@/components/ui/loading-state";
import type { Coverage } from "@/lib/posting/coverage";
import { jobName } from "@/lib/jobLabel";
import { deadlineLabel } from "@/lib/dates";

export const AI_RUN_LIMIT_RE = /^You've used all \d+ of your AI runs for the last 24 hours\b|^You've reached your limit of \d+ quick AI actions per hour\b|^(AI runs|Quick AI actions) are turned off for your account\./;

export type Prep = { kind: "idle" } | { kind: "running" } | { kind: "ready" } | { kind: "failed"; error: string };

function metaLine(job: Job): string {
  const role = job.title.trim();
  const company = job.company.trim();
  const roleLine = role && company ? `${role} at ${company}` : role || company;
  const status = STATUSES.find((s) => s.value === job.status)?.label ?? job.status;
  return [roleLine, job.location.trim(), status, job.deadline ? deadlineLabel(job.deadline) : ""]
    .filter((part) => part !== "")
    .join(" · ");
}

export function JobBrief({
  job, quiet, coverage, keywords, children,
}: { job: Job; quiet: boolean; coverage: Coverage | null; keywords?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label="Job overview" className="text-sm leading-relaxed text-fg">
      <h2 className="text-base font-semibold">{jobName(job)}</h2>
      <p className="text-[13px] text-muted">{metaLine(job)}</p>
      {coverage && !quiet && (
        <div className="mt-3">
          <p>{coverage.sentence}</p>
          {coverage.reasons.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[13px] text-muted">
              {coverage.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {keywords && <div className="mt-3">{keywords}</div>}
      <div className="mt-3 space-y-3 empty:hidden">{children}</div>
    </section>
  );
}

export function PrepStatus({
  job, quiet, prep, tutorReady, disabledReason, loadingResume, onCheckAgain, onOpenPosting,
}: {
  job: Job;
  quiet: boolean;
  prep: Prep;
  tutorReady: boolean;
  disabledReason?: string;
  loadingResume?: boolean;
  onCheckAgain: () => void;
  onOpenPosting: () => void;
}) {
  const running = prep.kind === "running";
  const failed = prep.kind === "failed" && !quiet;
  const limit = failed && AI_RUN_LIMIT_RE.test(prep.error);

  return (
    <>
      {quiet && (
        <p className="text-[13px] text-muted">
          You&apos;ve applied with this copy. Turn on &ldquo;Keep editing&rdquo; to tailor it again.
        </p>
      )}
      {running && <LoadingState label="Reading the posting against your resume" />}
      {failed && (
        <p role="alert" className="text-[13px]">
          <span className="text-bad">{prep.error}</span>
          {!limit && (
            <>
              {" "}
              <button type="button" className="text-fg underline underline-offset-2" onClick={onCheckAgain} disabled={!!disabledReason}>
                Try again
              </button>
            </>
          )}
        </p>
      )}
      {!quiet && !running && loadingResume && <LoadingState label="Loading your resume" />}
      {!quiet && !running && !failed && disabledReason && (
        <p className="text-[13px] text-muted">{disabledReason}</p>
      )}
      {!quiet && !running && !failed && !disabledReason && !loadingResume && !job.description.trim() && (
        <p className="text-[13px] text-muted">
          Paste the job description in the{" "}
          <button type="button" className="text-fg underline underline-offset-2" onClick={onOpenPosting}>
            Posting tab
          </button>{" "}
          to start tailoring.
        </p>
      )}
      {!quiet && prep.kind === "idle" && !tutorReady && !disabledReason && !loadingResume && !!job.description.trim() && (
        <p className="text-[13px] text-muted">
          The tutor starts once the posting is read against your resume.{" "}
          <button type="button" className="text-fg underline underline-offset-2" onClick={onCheckAgain}>
            Start tailoring
          </button>
        </p>
      )}
    </>
  );
}
