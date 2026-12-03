"use client";

import type { Job } from "@/lib/types";
import { countPlaceholders, plural } from "@/lib/facts";
import { PlaceholderTextarea } from "../PlaceholderTextarea";
import { LoadingState } from "@/components/ui/loading-state";
import { Menu, MenuItem } from "@/components/Menu";
import type { CoverLetterKind } from "@/components/coverLetterDownload";
import { PostingView } from "./PostingView";

export function PostingTab({ job, onPatch }: { job: Job; onPatch: (p: Partial<Job>) => void }) {
  return <PostingView job={job} onPatch={onPatch} />;
}

export function CoverLetterTab({
  job, quiet, writing, error, canWrite, onWrite, onCopy, onPatch, onDownload, downloading, downloadError,
}: {
  job: Job;
  quiet: boolean;
  writing: boolean;
  error: string;
  canWrite: boolean;
  onWrite: () => void;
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
          <button type="button" className={`${textButton} font-medium text-fg`} onClick={onWrite} disabled={writing || !canWrite}>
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
      {downloadError && (
        <p role="alert" className="mt-3 text-[13px] text-bad">{downloadError}</p>
      )}
      {error && !writing && !quiet && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <span className="text-bad">{error}</span>
          <button type="button" className={`${textButton} text-fg`} onClick={onWrite}>Retry</button>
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
