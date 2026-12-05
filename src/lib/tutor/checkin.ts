import type { TutorSettings } from "./types";

export const CHECKIN_ID_PREFIX = "checkin:";
export const CHECKIN_YES_CHIP = "Yes, something new";
export const CHECKIN_SNOOZE_CHIP = "Remind me next month";
export const CHECKIN_OFF_CHIP = "Stop these check-ins";
export const CHECKIN_SNOOZE_DAYS = 30;
export const CHECKIN_LEAD_IN = "It's been a while since your resume changed.";
export const CHECKIN_NEEDS_NUDGES = "Turn nudges on to get check-ins";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function parseShownAt(raw: string | null | undefined): Date | null {
  const t = raw ? Date.parse(raw) : NaN;
  return Number.isNaN(t) ? null : new Date(t);
}

export function checkinOpen({
  now,
  settings,
  lastShown,
  intervalDays,
}: {
  now: Date;
  settings: TutorSettings;
  lastShown: Date | null;
  intervalDays: number;
}): boolean {
  if (settings.checkin === "off" || settings.nudges === "off") return false;
  const snoozed = settings.checkin_snoozed_until ? Date.parse(settings.checkin_snoozed_until) : NaN;
  if (!Number.isNaN(snoozed) && snoozed > now.getTime()) return false;
  const snoozeReplaces = !Number.isNaN(snoozed) && (!lastShown || snoozed > lastShown.getTime());
  if (snoozeReplaces) return true;
  return !lastShown || now.getTime() - lastShown.getTime() >= intervalDays * DAY_MS;
}

export function checkinDue({
  now,
  lastChange,
  settings,
  lastShown,
  intervalDays,
}: {
  now: Date;
  lastChange: Date | null;
  settings: TutorSettings;
  lastShown: Date | null;
  intervalDays: number;
}): boolean {
  if (!lastChange) return false;
  if (now.getTime() - lastChange.getTime() < intervalDays * DAY_MS) return false;
  return checkinOpen({ now, settings, lastShown, intervalDays });
}

export function checkinQuestion(lastChange: Date, now: Date): string {
  const month = MONTHS[lastChange.getUTCMonth()];
  const label = lastChange.getUTCFullYear() === now.getUTCFullYear() ? month : `${month} ${lastChange.getUTCFullYear()}`;
  return `Anything new since ${label}? A project, a role, a result?`;
}

export function checkinSnoozeUntil(now: Date): string {
  return new Date(now.getTime() + CHECKIN_SNOOZE_DAYS * DAY_MS).toISOString();
}

export type CheckinChipOutcome = { kind: "snooze" } | { kind: "off" } | { kind: "send"; text: string };

export function checkinChipOutcome(chip: string): CheckinChipOutcome {
  if (chip === CHECKIN_SNOOZE_CHIP) return { kind: "snooze" };
  if (chip === CHECKIN_OFF_CHIP) return { kind: "off" };
  return { kind: "send", text: chip };
}
