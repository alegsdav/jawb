/**
 * Resume Tutor v1 data types (spec §4.2). Shapes of the rows the app shows and stores; the database
 * columns are in supabase/migrations/0012_tutor.sql. Pure types, no runtime code.
 */
import type { Fact } from "../types";
import type { TutorAction } from "./actions";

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

export type TutorSettings = { brutal?: boolean; nudges?: "on" | "low" | "off" };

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
  /** Validated actions emitted on this turn (assistant only; [] for user messages). */
  actions: TutorAction[];
  created_at: string;
};

/** Everything the About Me tab and the tutor know about the student. */
export type Memory = {
  profile: TutorProfile;
  experiences: Experience[];
  facts: Fact[];
  saved_bullets: SavedBullet[];
};
