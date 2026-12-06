"use client";

import type { ReactNode } from "react";
import type { Job } from "@/lib/types";
import { SUBMITTED_STATUSES } from "@/lib/outcomes";
import { DeadlineField } from "../DeadlineField";
import { Menu, MenuItem } from "../Menu";
import { LoadingState } from "@/components/ui/loading-state";
import type { Coverage } from "@/lib/posting/coverage";

function FitInput({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (v: string) => void }) {
  return (
    <span className="relative inline-grid max-w-full shrink-0 -mx-[5px]">
      <span aria-hidden className="invisible max-w-full overflow-hidden whitespace-pre border border-transparent px-1 py-0.5 text-[16px] sm:text-[15px]">
        {value || placeholder}
      </span>
      <input
        className="ghost-input absolute inset-0 w-full min-w-0 text-[15px]"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}

const TITLE_TEXT = "text-[28px] font-semibold leading-tight tracking-tight";

function HeadingField({
  value, placeholder, ariaLabel, onChange, hideWhenEmpty = false,
}: { value: string; placeholder: string; ariaLabel: string; onChange: (v: string) => void; hideWhenEmpty?: boolean }) {
  const collapsed = hideWhenEmpty && !value.trim();
  return (
    <span
      className={
        collapsed
          ? "inline-grid max-w-0 overflow-hidden group-hover/heading:-mx-[5px] group-hover/heading:max-w-full focus-within:-mx-[5px] focus-within:max-w-full"
          : "-mx-[5px] inline-grid max-w-full"
      }
    >
      <span aria-hidden className={`invisible col-start-1 row-start-1 block whitespace-pre-wrap break-words rounded-lg border border-transparent px-1 py-0.5 ${TITLE_TEXT}`}>
        {value || placeholder}
      </span>
      <textarea
        rows={1}
        cols={1}
        className={`ghost-input col-start-1 row-start-1 w-full min-w-0 self-stretch resize-none overflow-hidden ${TITLE_TEXT}`}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
      />
    </span>
  );
}

function JobHeading({
  company, title, onCompany, onTitle,
}: { company: string; title: string; onCompany: (v: string) => void; onTitle: (v: string) => void }) {
  return (
    <h1 className={`group/heading min-w-0 break-words ${TITLE_TEXT}`}>
      <HeadingField value={company} placeholder="Company" ariaLabel="Company" onChange={onCompany} hideWhenEmpty />
      {company.trim() ? " – " : null}
      <HeadingField value={title} placeholder="Job title" ariaLabel="Job title" onChange={onTitle} />
    </h1>
  );
}

const AI_RUN_LIMIT_RE = /^You've used all \d+ of your AI runs for the last 24 hours\b|^You've reached your limit of \d+ quick AI actions per hour\b|^(AI runs|Quick AI actions) are turned off for your account\./;

export type Prep = { kind: "idle" } | { kind: "running" } | { kind: "ready" } | { kind: "failed"; error: string };

export type OverviewProps = {
  job: Job;
  quiet: boolean;
  applied: boolean;
  prep: Prep;
  tutorReady: boolean;
  coverage: Coverage | null;
  disabledReason?: string;
  loadingResume?: boolean;
  notices: ReactNode;
  statusControl: ReactNode;
  onPatch: (p: Partial<Job>) => void;
  onDelete: () => void;
  onCheckAgain: () => void;
  onOpenPosting: () => void;
  commentSheet: boolean;
  onCommentSlot: (el: HTMLDivElement | null) => void;
};

export function JobOverview(p: OverviewProps) {
  const { job, prep } = p;
  const running = prep.kind === "running";
  const failed = prep.kind === "failed" && !p.quiet;
  const limit = failed && AI_RUN_LIMIT_RE.test(prep.error);
  const canCheck = !running && !p.quiet && !p.disabledReason && !p.loadingResume;

  return (
    <div>
      {p.notices && <div className="space-y-3 empty:hidden pb-8">{p.notices}</div>}

      <JobHeading
        company={job.company}
        title={job.title}
        onCompany={(v) => p.onPatch({ company: v })}
        onTitle={(v) => p.onPatch({ title: v })}
      />

      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1 text-[15px] text-muted">
        <FitInput value={job.location} placeholder="Location" onChange={(v) => p.onPatch({ location: v })} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted">
        {!p.applied && p.statusControl}
        <div className="[&_input]:border-transparent [&_input]:hover:border-border [&_input]:focus:border-fg/40">
          <DeadlineField compact value={job.deadline ?? null} status={job.status} onChange={(v) => p.onPatch({ deadline: v })} />
        </div>
        {SUBMITTED_STATUSES.has(job.status) && (
          <label className="inline-flex items-center gap-2">
            <span>Follow up</span>
            <input
              type="date"
              aria-label="Follow-up date"
              className="ghost-input border-transparent hover:border-border focus:border-fg/40 text-[13px]"
              value={job.follow_up_date ?? ""}
              onChange={(e) => p.onPatch({ follow_up_date: e.target.value || null })}
            />
          </label>
        )}
        {job.url && (
          <a href={job.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
            Open posting ↗
          </a>
        )}
        <Menu
          label="⋯"
          title="More actions"
          buttonClassName="-my-1 rounded-md px-1.5 text-[15px] leading-none text-muted hover:bg-surface-2 hover:text-fg"
        >
          <MenuItem onSelect={p.onCheckAgain} disabled={!canCheck}>
            {running ? <LoadingState label="Checking" /> : "Check fit again"}
          </MenuItem>
          <MenuItem onSelect={p.onDelete} danger>
            Delete job
          </MenuItem>
        </Menu>
      </div>

      {p.coverage && !p.quiet && (
        <div className="mt-4">
          <p className="text-[15px] leading-snug text-fg">{p.coverage.sentence}</p>
          {p.coverage.reasons.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[13px] text-muted">
              {p.coverage.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-4 space-y-3">
        {p.quiet && (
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
                <button type="button" className="text-fg underline underline-offset-2" onClick={p.onCheckAgain} disabled={!!p.disabledReason}>
                  Try again
                </button>
              </>
            )}
          </p>
        )}
        {!p.quiet && !running && p.loadingResume && <LoadingState label="Loading your resume" />}
        {!p.quiet && !running && !failed && p.disabledReason && (
          <p className="text-[13px] text-muted">{p.disabledReason}</p>
        )}
        {!p.quiet && !running && !failed && !p.disabledReason && !p.loadingResume && !job.description.trim() && (
          <p className="text-[13px] text-muted">
            Paste the job description in the{" "}
            <button type="button" className="text-fg underline underline-offset-2" onClick={p.onOpenPosting}>
              Posting tab
            </button>{" "}
            to start tailoring.
          </p>
        )}
        {!p.quiet && prep.kind === "idle" && !p.tutorReady && !p.disabledReason && !p.loadingResume && !!job.description.trim() && (
          <p className="text-[13px] text-muted">
            The tutor starts once the posting is read against your resume.{" "}
            <button type="button" className="text-fg underline underline-offset-2" onClick={p.onCheckAgain}>
              Start tailoring
            </button>
          </p>
        )}
      </div>

      <div data-doc-keep-selection className="mt-6">
        <div
          ref={p.onCommentSlot}
          className={`empty:hidden ${
            p.commentSheet
              ? "max-lg:visible max-lg:fixed max-lg:inset-x-2 max-lg:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:max-h-[45dvh] max-lg:overflow-y-auto max-lg:rounded-lg max-lg:shadow-lg"
              : ""
          }`}
        />
      </div>
    </div>
  );
}
