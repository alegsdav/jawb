"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import type { Analysis, Fit, Job, Resume } from "@/lib/types";
import { fitOf } from "@/lib/fit";
import { SUBMITTED_STATUSES } from "@/lib/outcomes";
import { docPlainText } from "@/lib/doc/model";
import { resumeDoc } from "@/lib/resume";
import { liveKeywords, meaningMatches } from "@/lib/keywords";
import { DeadlineField } from "../DeadlineField";
import { Menu, MenuItem } from "../Menu";
import { FlowText, flowEndMs } from "../FlowText";
import { LoadingState } from "@/components/ui/loading-state";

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

const LEAD: Record<Fit, string> = {
  strong: "You're a strong candidate for this role.",
  possible: "You have a good chance, but you're missing a few important things.",
  stretch: "Your resume isn't a close fit for this job yet.",
};

const VERDICT_MS = 300;

const ANALYSIS_LIMIT_RE = /^You've used all \d+ of your analyses for the last 24 hours\b|^AI analyses are turned off for your account\./;

function timeAgo(iso: string, now = Date.now()): string {
  const secs = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60],
  ];
  for (const [unit, size] of units) if (Math.abs(secs) >= size) return rtf.format(Math.round(secs / size), unit);
  return "just now";
}

const played = new Set<string>();

function useEntrance(key: string | null): boolean {
  const decided = useRef<{ key: string | null; play: boolean } | null>(null);
  if (decided.current?.key !== key) decided.current = { key, play: !!key && !played.has(key) };
  useEffect(() => {
    if (key) played.add(key);
  }, [key]);
  return decided.current.play;
}

const fadeClass = (play: boolean) => (play ? "ai-fade" : "");
const fadeStyle = (play: boolean, ms: number): CSSProperties | undefined => (play ? { animationDelay: `${ms}ms` } : undefined);

export type OverviewProps = {
  job: Job;
  quiet: boolean;
  applied: boolean;
  analysis: Analysis | null;
  analyzing: boolean;
  analyzeError: string;
  disabledReason?: string;
  loadingResume?: boolean;
  notices: ReactNode;
  statusControl: ReactNode;
  onPatch: (p: Partial<Job>) => void;
  onDelete: () => void;
  onAnalyze: () => void;
  onOpenPosting: () => void;
  commentSheet: boolean;
  onCommentSlot: (el: HTMLDivElement | null) => void;
  bulletAreaRef: Ref<HTMLDivElement>;
  questions: ReactNode;
  coach: ReactNode;
  resume: Resume | null;
};

const KEYWORD_SCAN_MS = 250;

function useDebouncedText(value: string, ms: number): string {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (!shown && value) {
      setShown(value);
      return;
    }
    const t = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` is only read to spot the first text
  }, [value, ms]);
  return shown || value;
}

export function JobOverview(p: OverviewProps) {
  const { job, analysis: a } = p;
  const fit = fitOf(a);
  const play = useEntrance(a?.analyzed_at ? `${job.id}:${a.analyzed_at}` : null);
  const verdictEnd = a ? flowEndMs(a.verdict, VERDICT_MS) : 0;
  const keywordsMs = verdictEnd + 80;
  const resumeText = useMemo(() => (p.resume ? docPlainText(resumeDoc(p.resume)) : ""), [p.resume]);
  const scanText = useDebouncedText(resumeText, KEYWORD_SCAN_MS);
  const hasResume = !!p.resume;
  const meaningOnly = useMemo(
    () => meaningMatches(a?.keywords.matched ?? [], resumeText),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resumeText is read only when the analysis or the resume's arrival changes
    [a?.keywords, hasResume],
  );
  const keywords = useMemo(
    () => liveKeywords(a?.keywords ?? { missing: [], matched: [] }, scanText, meaningOnly),
    [a?.keywords, scanText, meaningOnly],
  );
  const limit = !!p.analyzeError && ANALYSIS_LIMIT_RE.test(p.analyzeError);

  return (
    <div>
      {p.notices && <div className="space-y-3 empty:hidden pb-8">{p.notices}</div>}

      <div className={fadeClass(play)} style={fadeStyle(play, 0)}>
        <JobHeading
          company={job.company}
          title={job.title}
          onCompany={(v) => p.onPatch({ company: v })}
          onTitle={(v) => p.onPatch({ title: v })}
        />
      </div>

      <div className={`mt-2 flex min-w-0 flex-wrap items-center gap-x-1 text-[15px] text-muted ${fadeClass(play)}`} style={fadeStyle(play, 60)}>
        <FitInput value={job.location} placeholder="Location" onChange={(v) => p.onPatch({ location: v })} />
      </div>

      <div
        className={`mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted ${fadeClass(play)}`}
        style={fadeStyle(play, 120)}
      >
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
          <MenuItem onSelect={p.onAnalyze} disabled={p.analyzing || p.quiet || !!p.disabledReason || !!p.loadingResume}>
            {p.analyzing ? <LoadingState label="Analyzing" /> : a ? "Re-analyze" : "Analyze fit"}
          </MenuItem>
          <MenuItem onSelect={p.onDelete} danger>
            Delete job
          </MenuItem>
        </Menu>
      </div>

      <div className="mt-8 space-y-3">
        {p.quiet && (
          <p className="text-xs text-muted">
            {a ? "From before you applied. " : "No analysis was run before you applied. "}Turn on &ldquo;Keep editing&rdquo; to tailor this copy again.
          </p>
        )}
        {p.analyzing && <LoadingState label="Reading the posting against your resume" />}
        {p.analyzeError && !p.analyzing && !p.quiet && (
          <p role="alert" className="text-[13px]">
            <span className="text-bad">{p.analyzeError}</span>
            {!limit && (
              <>
                {" "}
                <button type="button" className="text-fg underline underline-offset-2" onClick={p.onAnalyze} disabled={!!p.disabledReason}>
                  Try again
                </button>
              </>
            )}
          </p>
        )}
        {a && fit && (
          <p className={`text-[17px] font-medium leading-snug text-fg ${fadeClass(play)}`} style={fadeStyle(play, 220)}>
            {LEAD[fit]}
          </p>
        )}
        {a && <FlowText text={a.verdict} animate={play} start={VERDICT_MS} className="text-[15px] leading-relaxed text-fg" />}
        {a?.analyzed_at && (
          <p className="text-xs text-muted" title={new Date(a.analyzed_at).toLocaleString()}>
            Analyzed {timeAgo(a.analyzed_at)}
          </p>
        )}
        {!a && !p.analyzing && !p.analyzeError && !p.quiet && p.loadingResume && <LoadingState label="Loading your resume" />}
        {!a && !p.analyzing && !p.analyzeError && !p.quiet && p.disabledReason && (
          <p className="text-[15px] text-muted">{p.disabledReason}</p>
        )}
        {!a && !p.analyzing && !p.analyzeError && !p.quiet && !p.disabledReason && !p.loadingResume && !job.description.trim() && (
          <p className="text-[15px] text-muted">
            Paste the job description in the{" "}
            <button type="button" className="text-fg underline underline-offset-2" onClick={p.onOpenPosting}>
              Posting tab
            </button>{" "}
            to get an analysis.
          </p>
        )}
      </div>

      {a && keywords.length > 0 && (
        <ul
          aria-label="Keywords from the posting"
          className={`mt-6 flex flex-wrap gap-1.5 ${fadeClass(play)}`}
          style={fadeStyle(play, keywordsMs)}
        >
          {keywords.map(({ keyword: k, group, found }) => (
            <li key={`${group}:${k}`}>
              {found ? (
                <span title="On your resume" className="inline-flex items-center rounded-[4px] px-2 py-0.5 text-[13px] text-fg bg-good/[0.07]">
                  <span className="sr-only">On your resume: </span>
                  {k}
                </span>
              ) : (
                <span title="Missing from your resume" className="inline-flex items-center rounded-[4px] px-2 py-0.5 text-[13px] text-fg bg-bad/[0.07]">
                  <span className="sr-only">Missing from your resume: </span>
                  {k}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div ref={p.bulletAreaRef} data-doc-keep-selection className="mt-12 space-y-10">
        <div
          ref={p.onCommentSlot}
          className={`empty:hidden ${
            p.commentSheet
              ? "max-lg:visible max-lg:fixed max-lg:inset-x-2 max-lg:bottom-[calc(4.25rem+env(safe-area-inset-bottom))] max-lg:z-30 max-lg:max-h-[45dvh] max-lg:overflow-y-auto max-lg:rounded-lg max-lg:shadow-lg"
              : ""
          }`}
        />
        {p.questions}
        {p.coach}
      </div>
    </div>
  );
}
