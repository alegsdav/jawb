import type { DocJSON, PageSetup } from "./doc/types";
import type { JobResearch } from "./research";

/**
 * Inline formatting over the characters [from, to) of one plain-text field (a bullet's text, an entry's
 * title, ...). The text itself stays plain, so the AI, the number checks, placeholders and facts read it
 * unchanged; formatting lives next to it. Canonical form (see cleanMarks in richText.ts): sorted,
 * non-overlapping, each range carries its full format, ranges with no format are omitted, adjacent equal
 * ranges are merged. Absent flags mean regular weight, upright, no underline, 11pt.
 */
export type Mark = { from: number; to: number; bold?: true; italic?: true; underline?: true; size?: number };

export type Para = {
  align?: "center" | "right" | "justify";
  rule?: true;
  caps?: true;
  spaceBefore?: number;
};

export type Bullet = { id: string; text: string; marks?: Mark[]; para?: Para };

/** Legacy (resume version 2) whole-field bold/italic override. Only read when migrating old data (textStyle.ts). */
export type TextStyle = { bold?: boolean; italic?: boolean };

/**
 * One entry in a section. Its lines in the document:
 *   title              location        (the "entry" line; location right-aligned after a tab)
 *   subtitle           dates           (the "role" line; only when subtitle or dates is set)
 *   bullets
 * Items with no bullets, dates or location are one plain line (`title`; `subtitle` is only non-empty in
 * data from before version 3, where the line was "title: subtitle").
 * Formatting is explicit (marks/para); nothing about a field implies a look.
 */
export type Item = {
  id: string;
  title: string;
  subtitle: string;
  location: string;
  dates: string;
  bullets: Bullet[];
  marks?: { title?: Mark[]; subtitle?: Mark[]; location?: Mark[]; dates?: Mark[] };
  para?: { entry?: Para; role?: Para };
};

export type Section = {
  id: string;
  title: string;
  items: Item[];
  marks?: Mark[];
  para?: Para;
};

export type Resume = {
  /**
   * 4 = the document (`doc`) is the source of truth. 3 = explicit formatting (marks/para). 2 = Harvard defaults
   * implied by field, with `styles` overrides. 2+ = title is the organization/school (line 1), subtitle is the
   * role/degree (line 2). Versions 1-3 are migrated to a document by normalizeResume (see doc/legacy.ts).
   */
  version?: number;
  /** The resume document (TipTap JSON, see doc/types.ts). Required from version 4; the source of truth. */
  doc?: DocJSON;
  page?: PageSetup;
  /**
   * DERIVED from `doc` by outlineFromDoc (via withDoc), for the AI, facts and coaching code. Not edited directly in
   * version 4: change the document instead.
   */
  header: {
    name: string;
    contact: string;
    marks?: { name?: Mark[]; contact?: Mark[] };
    para?: { name?: Para; contact?: Para };
  };
  /** DERIVED from `doc` by outlineFromDoc (via withDoc), for the AI, facts and coaching code. Not edited directly in version 4. */
  sections: Section[];
  facts?: string[];
  /**
   * Tailored copies only: the master's text at the time the copy was made (or last pulled from the
   * master), keyed by bullet id, plus "header.name" / "header.contact". Used to tell which bullets the
   * user edited in the copy and which ones can safely take a newer master wording. Never rendered.
   */
  baseline?: Record<string, string>;
  baselineFormats?: Record<string, string>;
};

export type FactSource = "resume" | "builder" | "answer" | "coaching" | "manual" | "extracted" | "legacy" | "tutor" | "material";

/**
 * One true thing about the student (migration 0005), fed to the AI so it doesn't re-ask. Never printed,
 * exported to PDF or put in a snapshot. A fact linked to a bullet (resume_id + bullet_id) mirrors that
 * bullet's text; the link is cleared (the fact stays) when the bullet is emptied or deleted. A fact
 * with a [placeholder] is a draft (`active: false`) until the placeholder is filled; the AI sees only
 * active facts.
 */
export type Fact = {
  id: string;
  text: string;
  source: FactSource;
  source_label: string | null;
  active: boolean;
  resume_id: string | null;
  bullet_id: string | null;
  entry_id: string | null;
  experience_id: string | null;
  message_id: string | null;
  created_at: string;
  updated_at: string;
};

export type JobStatus = "to_apply" | "applied" | "interview" | "offer" | "rejected" | "skipped";

export const STATUSES: { value: JobStatus; label: string }[] = [
  { value: "to_apply", label: "To apply" },
  { value: "applied", label: "Applied" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
  { value: "rejected", label: "Rejected" },
  { value: "skipped", label: "Skipped" },
];

/** Coarse fit bucket. A 0-100 score isn't calibrated or stable, so the UI only shows this. */
export type Fit = "strong" | "possible" | "stretch";

export type Analysis = {
  fit: Fit;
  /** @deprecated old analyses stored a number; normalizeAnalysis maps it to `fit`. */
  fit_score?: number;
  verdict: string;
  keywords: { matched: string[]; missing: string[] };
  strengths: string[];
  gaps: { issue: string; severity: "high" | "medium" | "low"; fix: string }[];
  bullets: {
    bullet_id: string;
    rating: "strong" | "ok" | "weak";
    note: string;
    rewrite: string;
    why?: string;
    /** The bullet's text when it was rated. Feedback is stale once the bullet no longer reads like this. */
    original?: string;
  }[];
  questions: {
    id: string;
    question: string;
    why: string;
    bullet_id?: string;
    placeholder?: string;
  }[];
  answers?: Record<string, string>;
  dismissed?: string[];
  analyzed_at?: string;
};

export type ReviewCore = Pick<Analysis, "bullets" | "questions" | "answers" | "dismissed">;

/**
 * The one-time AI review of the master resume (no job posting), stored on the master row's `analysis`
 * column (migration 0011). Judges bullets on substance for any recruiter.
 */
export type MasterAnalysis = {
  verdict: string;
  weakest: string[];
  strengths: string[];
  gaps: Analysis["gaps"];
  bullets: Analysis["bullets"];
  questions: Analysis["questions"];
  answers?: Record<string, string>;
  dismissed?: string[];
  analyzed_at?: string;
};

export type Job = {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  description: string;
  status: JobStatus;
  date_applied: string | null;
  follow_up_date: string | null;
  notes: string;
  analysis: Analysis | null;
  cover_letter: string;
  deadline: string | null;
  /** Frozen copy of the tailored resume when the job was marked Applied (migration 0002). */
  submitted_resume: Resume | null;
  submitted_at: string | null;
  submitted_tailored: boolean | null;
  /** Set the first time the status enters Interview or Offer; stays true after a later Rejected (migration 0003). */
  reached_interview?: boolean | null;
  research?: JobResearch | null;
  name?: string | null;
  created_at: string;
  updated_at: string;
};

export type ResumeRow = {
  id: string;
  name: string;
  is_master: boolean;
  job_id: string | null;
  content: Resume;
  updated_at: string;
};
