import type { Fact } from "../types";
import type { TutorActionResult } from "./actions";

export type TutorScope = { kind: "master" } | { kind: "job"; job_id: string };

export const MASTER_SCOPE: TutorScope = { kind: "master" };

export type ExperienceKind = "work" | "project" | "leadership" | "education" | "other";

export type Experience = {
  id: string;
  kind: ExperienceKind;
  title: string;
  org: string | null;
  dates: string | null;
  location: string | null;
  entry_id: string | null;
  created_at: string;
  updated_at: string;
};

/** A bullet the student explicitly saved "for later" under an experience. Never filled in automatically. */
export type SavedBullet = { id: string; experience_id: string; text: string; created_at: string };

export type TutorSettings = {
  brutal?: boolean;
  nudges?: "on" | "low" | "off";
  consent_asked?: boolean;
  build_mode?: boolean;
  checkin?: "on" | "off";
  checkin_snoozed_until?: string;
};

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

export type MemoryWriteName = "save_fact" | "update_fact" | "link_fact" | "create_experience" | "set_goal" | "save_skill";

/**
 * A memory write the server refused. Shown as "Couldn't save: <reason>" and stored with the message, so it survives a
 * reload. `reason` is plain English (honesty.ts plainSaveReason), never the model's raw input.
 */
export type RejectedSave = { id: string; rejected: { name: MemoryWriteName; reason: string } };

export type TutorStoredAction = TutorActionResult | RejectedSave;

export type TutorMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  actions: TutorStoredAction[];
  created_at: string;
};

export type Memory = {
  profile: TutorProfile;
  experiences: Experience[];
  facts: Fact[];
  saved_bullets: SavedBullet[];
  day_summary?: string;
};

/**
 * tutor_profile.nudge_state (migration 0013): when the tutor last nudged the student, when it last posted a check-in,
 * and a hash of each bullet's text as of its last re-check (so an unchanged bullet isn't re-checked).
 *
 * Not in About Me on purpose: this is bookkeeping. It is never placed in a prompt. The model reads only the bullet
 * text (the resume) and the facts, and `checked` holds SHA-256 hashes of bullet text, which show the student nothing.
 */
export type NudgeState = {
  last_nudge_at?: string;
  checkin_last_at?: string;
  checked?: Record<string, string>;
};
