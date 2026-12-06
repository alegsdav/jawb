import type { Job, JobStatus, Resume } from "./types";
import { applyDates } from "./dates";
import { flattenDoc } from "./doc/model";
import { resumeDoc } from "./resume";
import { preApplyIssues, type PreApplyIssue } from "./preApplyCheck";
import { INTERVIEW_STATUSES, isTailored, shouldOfferUnsubmit, shouldSnapshot, snapshotPatch, unsubmitPatch } from "./outcomes";

export const UNSUBMIT_QUESTION = "Clear the submitted copy and applied date?";

export const preApplyQuestion = (issues: PreApplyIssue[]) =>
  `Before you mark it applied, check this copy:\n${issues.slice(0, 3).map((i) => `- ${i.message}`).join("\n")}${issues.length > 3 ? `\n(and ${issues.length - 3} more)` : ""}\nMark it anyway?`;

/**
 * Every visible paragraph of a resume's document (what an employer sees; never facts or baseline). The one
 * helper for this: pdfDownload's `resumeTexts` is the same function.
 */
export function visibleTexts(r: Resume): string[] {
  return flattenDoc(resumeDoc(r)).map((p) => p.text);
}

export type StatusChangeInput = {
  job: Pick<Job, "status" | "submitted_at" | "date_applied" | "reached_interview">;
  next: JobStatus;
  sentResume: Resume | null;
  master: Resume | null;
  confirm: (message: string) => boolean | Promise<boolean>;
  review?: (issues: PreApplyIssue[], sent: Resume) => Promise<Resume | null>;
  now?: Date;
};

export async function applyStatusChange(input: StatusChangeInput): Promise<Partial<Job> | null> {
  const { job, next, sentResume, master, confirm, review, now = new Date() } = input;
  const patch: Partial<Job> = { status: next };

  if (shouldSnapshot(next, job.submitted_at)) {
    const original = sentResume ?? master;
    let sent = original;
    if (sent) {
      const issues = preApplyIssues(sent);
      if (issues.length) {
        if (review) {
          const reviewed = await review(issues, sent);
          if (!reviewed) return null;
          sent = reviewed;
        } else if (!(await confirm(preApplyQuestion(issues)))) return null;
      }
      Object.assign(patch, snapshotPatch(sent, master), original ? { submitted_tailored: isTailored(original, master) } : {});
    }
    if (!job.date_applied) Object.assign(patch, applyDates(now));
  } else if (shouldOfferUnsubmit(next, job.submitted_at)) {
    if (await confirm(UNSUBMIT_QUESTION)) Object.assign(patch, unsubmitPatch());
  }

  if (INTERVIEW_STATUSES.has(next)) patch.reached_interview = true;
  return patch;
}

export function normalizeJobUrl(url: string | null | undefined): string {
  const raw = (url ?? "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol)) return "";
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

const normName = (t: string | null | undefined) => (t ?? "").toLowerCase().replace(/\s+/g, " ").trim();

export function findDuplicateJob<T extends Pick<Job, "url" | "company" | "title">>(
  jobs: readonly T[],
  candidate: Partial<Pick<Job, "url" | "company" | "title">>,
): T | null {
  const url = normalizeJobUrl(candidate.url);
  const company = normName(candidate.company);
  const title = normName(candidate.title);
  return (
    jobs.find(
      (j) =>
        (!!url && normalizeJobUrl(j.url) === url) ||
        (!!company && !!title && normName(j.company) === company && normName(j.title) === title),
    ) ?? null
  );
}
