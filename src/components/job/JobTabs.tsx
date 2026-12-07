"use client";

import { useState, type ReactNode } from "react";
import type { Job } from "@/lib/types";
import { countPlaceholders, plural } from "@/lib/facts";
import { emptyResearch, RESEARCH_LIMITS, type JobResearch } from "@/lib/research";
import { PlaceholderTextarea } from "../PlaceholderTextarea";
import { LoadingState } from "@/components/ui/loading-state";
import { Menu, MenuItem } from "@/components/Menu";
import type { CoverLetterKind } from "@/components/coverLetterDownload";
import type { SimilarLetter } from "@/lib/letterSimilarity";
import { GrowTextarea, PostingView } from "./PostingView";
import { InlineInput } from "./InlineInput";
import { DeadlineButton } from "../DeadlineField";
import { SUBMITTED_STATUSES } from "@/lib/outcomes";

export function PostingTab({
  job, quiet, statusControl, onPatch, onPullResearch,
}: {
  job: Job;
  quiet: boolean;
  statusControl: ReactNode;
  onPatch: (p: Partial<Job>) => void;
  onPullResearch: () => Promise<string>;
}) {
  const properties = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted">
      <InlineInput value={job.title} placeholder="Job title" className="text-[13px]" onChange={(v) => onPatch({ title: v })} />
      <InlineInput value={job.company} placeholder="Company" className="text-[13px]" onChange={(v) => onPatch({ company: v })} />
      <InlineInput value={job.location} placeholder="Location" className="text-[13px]" onChange={(v) => onPatch({ location: v })} />
      {statusControl}
      <DeadlineButton value={job.deadline ?? null} status={job.status} onChange={(v) => onPatch({ deadline: v })} />
      {SUBMITTED_STATUSES.has(job.status) && (
        <label className="inline-flex items-center gap-2">
          <span>Follow up</span>
          <input
            type="date"
            aria-label="Follow-up date"
            className="ghost-input border-transparent hover:border-border focus:border-fg/40 text-[13px]"
            value={job.follow_up_date ?? ""}
            onChange={(e) => onPatch({ follow_up_date: e.target.value || null })}
          />
        </label>
      )}
    </div>
  );
  return (
    <div>
      <PostingView job={job} onPatch={onPatch} properties={properties} />
      <CompanyResearch job={job} quiet={quiet} onPatch={onPatch} onPullResearch={onPullResearch} />
    </div>
  );
}

const RESEARCH_HEADING = "mt-10 text-[15px] font-semibold text-fg";
const PILL = "rounded-full border border-border px-2.5 py-0.5 text-[13px] text-fg";

function CompanyResearch({
  job, quiet, onPatch, onPullResearch,
}: {
  job: Job;
  quiet: boolean;
  onPatch: (p: Partial<Job>) => void;
  onPullResearch: () => Promise<string>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const research: JobResearch = { ...emptyResearch(), ...(job.research ?? {}) };
  const hasSource = !!research.url.trim() || !!research.page_text.trim() || !!research.notes.trim();
  const locked = quiet || busy;
  const set = (p: Partial<JobResearch>) => onPatch({ research: { ...research, ...p } });
  const pull = async () => {
    setBusy(true);
    setError("");
    const message = await onPullResearch();
    setError(message);
    setBusy(false);
  };
  const textButton = "inline-flex min-h-10 items-center text-[13px] underline-offset-2 hover:underline disabled:no-underline disabled:opacity-50 sm:min-h-0";

  return (
    <section className="mt-2">
      <h3 className={RESEARCH_HEADING}>Company research (optional)</h3>
      <div className="mt-3 space-y-3 text-[14px] leading-relaxed text-fg">
        <input
          type="url"
          value={research.url}
          placeholder="Careers or About page link"
          maxLength={RESEARCH_LIMITS.url}
          aria-label="Careers or About page link"
          disabled={locked}
          className="block w-full min-w-0 border-0 bg-transparent p-0 text-[13px] text-muted placeholder:text-muted focus:outline-none disabled:opacity-60"
          onChange={(e) => set({ url: e.target.value })}
        />
        <GrowTextarea
          aria-label="Or paste text from it"
          placeholder="Or paste text from it"
          value={research.page_text}
          maxLength={RESEARCH_LIMITS.page_text}
          disabled={locked}
          className="disabled:opacity-60"
          onChange={(e) => set({ page_text: e.target.value })}
        />
        <GrowTextarea
          aria-label="Notes on people in this role"
          placeholder="What do people in this role highlight? (LinkedIn needs a login, so paste or type it)"
          value={research.notes}
          maxLength={RESEARCH_LIMITS.notes}
          disabled={locked}
          className="disabled:opacity-60"
          onChange={(e) => set({ notes: e.target.value })}
        />
      </div>
      {!quiet && (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
          <button
            type="button"
            className={`${textButton} font-medium text-fg`}
            onClick={pull}
            disabled={busy || !hasSource}
          >
            {busy ? <LoadingState label="Pulling out" /> : "Pull out their language"}
          </button>
        </div>
      )}
      {error && !busy && <p role="alert" className="mt-3 text-[13px] text-bad">{error}</p>}
      {(research.phrases.length > 0 || research.values.length > 0) && (
        <div className="mt-4 space-y-3">
          {research.phrases.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Phrases the company uses">
              {research.phrases.map((p) => <li key={p} className={PILL}>{p}</li>)}
            </ul>
          )}
          {research.values.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Values the company states">
              {research.values.map((v) => <li key={v} className={PILL}>{v}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export function CoverLetterTab({
  job, quiet, writing, error, canWrite, similar, onWrite, onCopy, onPatch, onDownload, downloading, downloadError,
}: {
  job: Job;
  quiet: boolean;
  writing: boolean;
  error: string;
  canWrite: boolean;
  similar: SimilarLetter | null;
  onWrite: (distinctFrom?: string) => void;
  onCopy: () => void;
  onPatch: (p: Partial<Job>) => void;
  onDownload: (kind: CoverLetterKind) => void;
  downloading: boolean;
  downloadError: string;
}) {
  const coverPlaceholders = countPlaceholders([job.cover_letter]);
  const textButton = "inline-flex min-h-10 items-center text-[13px] underline-offset-2 hover:underline disabled:no-underline disabled:opacity-50 sm:min-h-0";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {quiet && <p className="text-[13px] text-muted">The letter as you last saved it here.</p>}
        {!quiet && (
          <button type="button" className={`${textButton} font-medium text-fg`} onClick={() => onWrite()} disabled={writing || !canWrite}>
            {writing ? <LoadingState label="Writing" /> : job.cover_letter ? "Regenerate" : "Draft cover letter"}
          </button>
        )}
        {job.cover_letter && (
          <button type="button" className={`${textButton} text-muted`} onClick={onCopy}>
            Copy as text
          </button>
        )}
        {coverPlaceholders > 0 && !quiet && (
          <span className="text-[13px] text-muted">{plural(coverPlaceholders, "placeholder")} left</span>
        )}
        {job.cover_letter.trim() && (
          <div className="ml-auto">
            <Menu
              label={downloading ? <LoadingState label="Preparing" /> : "Download"}
              buttonClassName={`${textButton} font-medium text-fg`}
              disabled={downloading}
            >
              <MenuItem onSelect={() => onDownload("docx")}>Word (.docx)</MenuItem>
              <MenuItem onSelect={() => onDownload("pdf")}>PDF</MenuItem>
              <MenuItem onSelect={() => onDownload("txt")}>Plain text (.txt)</MenuItem>
            </Menu>
          </div>
        )}
      </div>
      {similar && !quiet && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <span className="text-muted">
            This reads a lot like your letter for {similar.company || "another job"}. Want me to make it more specific to {job.company || "this job"}?
          </span>
          <button type="button" className={`${textButton} font-medium text-fg`} onClick={() => onWrite(similar.job_id)} disabled={writing || !canWrite}>
            Make it more specific
          </button>
        </div>
      )}
      {downloadError && (
        <p role="alert" className="mt-3 text-[13px] text-bad">{downloadError}</p>
      )}
      {error && !writing && !quiet && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <span className="text-bad">{error}</span>
          <button type="button" className={`${textButton} text-fg`} onClick={() => onWrite()}>Retry</button>
        </div>
      )}
      <div className="mt-6">
        <PlaceholderTextarea
          boxClassName="w-full min-h-[50vh] text-[15px] leading-relaxed"
          className="focus:outline-none"
          value={job.cover_letter}
          placeholder="Draft a cover letter, or write your own here."
          aria-label="Cover letter"
          onChange={(e) => onPatch({ cover_letter: e.target.value })}
        />
      </div>
    </div>
  );
}
