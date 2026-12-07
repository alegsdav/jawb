/**
 * Calendar dates (YYYY-MM-DD) in the user's local time zone. Deadlines, applied dates and follow-ups
 * are days on a calendar, not instants, so never derive them from `toISOString()` (UTC): in the US
 * evening that is already tomorrow.
 */

const pad = (n: number) => String(n).padStart(2, "0");

export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(date: string, days: number) {
  return localToday(new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + days));
}

export function daysUntil(date: string, today = localToday()) {
  const ms = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((ms(date) - ms(today)) / 86400000);
}

export const FOLLOW_UP_DAYS = 10;

export function applyDates(now = new Date()) {
  const today = localToday(now);
  return { date_applied: today, follow_up_date: addDays(today, FOLLOW_UP_DAYS) };
}

export function shortDate(date: string, withYear = false) {
  const d = new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
}

export function deadlineLabel(deadline: string | null, today = localToday()) {
  if (!deadline) return "Deadline";
  return `Deadline · ${shortDate(deadline, deadline.slice(0, 4) !== today.slice(0, 4))}`;
}
