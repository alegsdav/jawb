import { GENERIC_MESSAGE, type ApiResult } from "./api";
import { addedOn, type IntakeBody } from "./addJob";
import { jobLabel } from "./jobLabel";

export const UNTITLED = "Untitled";

const CLOSED_MESSAGE = "This posting isn't open anymore, so it wasn't added.";
const LISTING_MESSAGE = "That link goes to a list of openings, not one job. Open the job you want and copy its link.";

export type AddFailureKind = "closed" | "listing" | "duplicate" | "pasteOnly" | "unreadable" | "other";
export type AddFailure = {
  kind: AddFailureKind;
  heading: string;
  message: string;
  dup?: { id: string; created_at: string };
  site?: string;
  link?: string;
};
export type IntakeOk = { id: string; company: string; title: string };
export type PendingJob = { key: string; body: IntakeBody } & (
  | { status: "adding" }
  | { status: "named"; id: string; label: string }
  | { status: "failed"; failure: AddFailure }
);

export function failureFromIntake(result: ApiResult<IntakeOk>, body: IntakeBody): AddFailure {
  if (result.duplicate) {
    const dup = result.duplicate;
    const when = addedOn(dup.created_at);
    return {
      kind: "duplicate",
      heading: "Already on your list",
      message: when ? `You added this job on ${when}.` : "You already added this job.",
      dup,
    };
  }
  if (result.listing) {
    return { kind: "listing", heading: "That link is a list of jobs", message: result.error ?? LISTING_MESSAGE };
  }
  if (result.closed) {
    return { kind: "closed", heading: "This posting is closed", message: result.error ?? CLOSED_MESSAGE };
  }
  if (result.pasteOnly) {
    return {
      kind: "pasteOnly",
      heading: `${result.pasteOnly} needs a login`,
      message: "Copy the job description from the posting and paste it below. The link is kept.",
      site: result.pasteOnly,
      link: body.url,
    };
  }
  if (result.unreadable && body.url && !body.text) {
    return {
      kind: "unreadable",
      heading: "Couldn't read this page",
      message: result.error ?? "Couldn't read that page. Paste the job description and keep the link.",
      link: body.url,
    };
  }
  return { kind: "other", heading: "Something went wrong", message: result.error ?? GENERIC_MESSAGE };
}

export function settle(current: PendingJob | null, key: string, result: ApiResult<IntakeOk>): PendingJob | null {
  if (!current || current.key !== key) return current;
  const data = result.data;
  if (data?.id) {
    return {
      key,
      body: current.body,
      status: "named",
      id: data.id,
      label: jobLabel({ company: data.company, title: data.title }),
    };
  }
  return { key, body: current.body, status: "failed", failure: failureFromIntake(result, current.body) };
}
