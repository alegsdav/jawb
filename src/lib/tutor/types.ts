/**
 * Resume Tutor v1 data types (spec §4.2). Shapes of the rows the app shows and stores; the database
 * columns are in supabase/migrations/0012_tutor.sql. Pure types, no runtime code.
 */
import type { Fact } from "../types";
import type { TutorActionResult } from "./actions";

export type ExperienceKind = "work" | "project" | "leadership" | "education" | "other";

export type Experience = {
  id: string;
  kind: ExperienceKind;
  title: string;
  org: string | null;
  dates: string | null;
  location: string | null;
  /** The id of the entry on the master document; null = "Not on resume". */
  entry_id: string | null;
  created_at: string;
  updated_at: string;
};

/** A bullet the student explicitly saved "for later" under an experience. Never filled in automatically. */
export type SavedBullet = { id: string; experience_id: string; text: string; created_at: string };

/** `consent_asked`: the one-time "share suggestion choices?" card was answered (spec v2 §1.7). */
/** build_mode: the student chose "build it with me" on the clean template (see resumeTemplate.ts). */
export type TutorSettings = { brutal?: boolean; nudges?: "on" | "low" | "off"; consent_asked?: boolean; build_mode?: boolean };

/** The silent first-run review (never shown as a report). */
export type TutorPriorities = {
  strengths: string[];
  gaps: string[];
  weakest_bullet_ids: string[];
  opener_strength?: string;
};

export type TutorProfile = {
  summary: string;
  goals: string[];
  avoid: string[];
  skills: string[];
  settings: TutorSettings;
  priorities: TutorPriorities;
  data_consent: boolean;
  onboarded_at: string | null;
};

export type TutorMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Validated actions emitted on this turn, with their ids and applied results (assistant only; [] for user messages). */
  actions: TutorActionResult[];
  created_at: string;
};

/** Everything the About Me tab and the tutor know about the student. */
export type Memory = {
  profile: TutorProfile;
  experiences: Experience[];
  facts: Fact[];
  saved_bullets: SavedBullet[];
};

/**
 * tutor_profile.nudge_state (migration 0013): when the tutor last nudged the student, and a hash of each
 * bullet's text as of its last re-check (so an unchanged bullet isn't re-checked).
 */
export type NudgeState = {
  last_nudge_at?: string;
  checked?: Record<string, string>;
};
