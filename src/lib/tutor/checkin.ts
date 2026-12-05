import type { TutorSettings } from "./types";

export const CHECKIN_ID_PREFIX = "checkin:";
export const CHECKIN_YES_CHIP = "Yes, something new";
export const CHECKIN_SNOOZE_CHIP = "Remind me next month";
export const CHECKIN_OFF_CHIP = "Stop these check-ins";
export const CHECKIN_SNOOZE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function checkinDue({
  now,
  lastChange,
  settings,
  intervalDays,
}: {
  now: Date;
  lastChange: Date | null;
  settings: TutorSettings;
  intervalDays: number;
}): boolean {
  if (settings.checkin === "off" || settings.nudges === "off") return false;
  if (!lastChange) return false;
  if (now.getTime() - lastChange.getTime() < intervalDays * DAY_MS) return false;
  const snoozed = settings.checkin_snoozed_until ? Date.parse(settings.checkin_snoozed_until) : NaN;
  if (snoozed > now.getTime()) return false;
  const lastShown = settings.checkin_last_at ? Date.parse(settings.checkin_last_at) : NaN;
  if (!Number.isNaN(lastShown) && now.getTime() - lastShown < intervalDays * DAY_MS) return false;
  return true;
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
