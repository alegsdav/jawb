import { pasteOnlySite } from "@/lib/jobsites";
import type { Job } from "@/lib/types";

const URL_RE = /^https?:\/\/\S+$/i;

export function isLinkInput(raw: string): boolean {
  return URL_RE.test(raw.trim());
}

export function isHttpUrl(s: string): boolean {
  if (!URL_RE.test(s)) return false;
  try {
    return /^https?:$/.test(new URL(s).protocol);
  } catch {
    return false;
  }
}

export type ExistingJob = Pick<Job, "id" | "url" | "company" | "title" | "created_at">;

export type IntakeBody = { url?: string; text?: string };

export type PasteReason = { site?: string; failed?: string };

export function addedOn(createdAt: string): string {
  const d = new Date(createdAt);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export type OneBoxInput =
  | { kind: "empty" }
  | { kind: "site"; url: string; site: string }
  | { kind: "url"; url: string }
  | { kind: "text"; text: string }
  | { kind: "error"; message: string };

/**
 * Sorts what's in the one box. One word with no spaces is never a description: a half-typed link ("http//x",
 * "www.acme") or a stray word would otherwise create an "Untitled role" job and spend an analysis.
 */
export function classifyOneBox(raw: string): OneBoxInput {
  const value = raw.trim();
  if (!value) return { kind: "empty" };
  if (URL_RE.test(value)) {
    const site = pasteOnlySite(value);
    return site ? { kind: "site", url: value, site } : { kind: "url", url: value };
  }
  if (!/\s/.test(value)) {
    const looksLikeLink = /^http/i.test(value) || value.startsWith("www.") || /[./]/.test(value);
    return {
      kind: "error",
      message: looksLikeLink
        ? "That doesn't look like a link. Paste the full address starting with https://"
        : "Paste a link to the posting or the full job description.",
    };
  }
  return { kind: "text", text: value };
}

export function pasteBody(link: string, desc: string): { ok: true; body: IntakeBody } | { ok: false; message: string } {
  const url = link.trim();
  if (url && !isHttpUrl(url)) {
    return { ok: false, message: "That doesn't look like a link. Paste the full address starting with https://" };
  }
  if (!desc.trim()) return { ok: false, message: "Paste the job description first." };
  return { ok: true, body: { ...(url ? { url } : {}), text: desc.trim() } };
}

export function addHint(mode: "one" | "paste", input: string, link: string): string {
  if (mode === "paste") return link.trim() ? "Saves the description and keeps the link." : "";
  const c = classifyOneBox(input);
  switch (c.kind) {
    case "empty":
      return "";
    case "site":
      return `${c.site} needs a login: paste the text next.`;
    case "url":
      return "Reads the posting from the link.";
    default:
      return "Uses the pasted description.";
  }
}
