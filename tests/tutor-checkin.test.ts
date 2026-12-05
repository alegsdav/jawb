import { describe, expect, it } from "vitest";
import {
  CHECKIN_NEEDS_NUDGES,
  CHECKIN_OFF_CHIP,
  CHECKIN_SNOOZE_CHIP,
  CHECKIN_YES_CHIP,
  checkinChipOutcome,
  checkinDue,
  checkinQuestion,
  checkinSnoozeUntil,
} from "@/lib/tutor/checkin";
import { MemoryPatchSchema } from "@/lib/tutor/api-contract";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-05T12:00:00.000Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);
const due = (over: Partial<Parameters<typeof checkinDue>[0]> = {}) =>
  checkinDue({ now, lastChange: daysAgo(120), settings: {}, lastShown: null, intervalDays: 90, ...over });

describe("checkinDue", () => {
  it("89 days since the last change is not due, 90 days is", () => {
    expect(due({ lastChange: daysAgo(89) })).toBe(false);
    expect(due({ lastChange: daysAgo(90) })).toBe(true);
  });

  it("is off when the student turned check-ins off", () => {
    expect(due({ settings: { checkin: "off" } })).toBe(false);
  });

  it("is off when nudges are off", () => {
    expect(due({ settings: { nudges: "off" } })).toBe(false);
  });

  it("is on by default (checkin missing)", () => {
    expect(due({ settings: { nudges: "low" } })).toBe(true);
  });

  it("stays quiet during an active snooze and resumes after it expires", () => {
    expect(due({ settings: { checkin_snoozed_until: new Date(now.getTime() + DAY).toISOString() } })).toBe(false);
    expect(due({ settings: { checkin_snoozed_until: new Date(now.getTime() - DAY).toISOString() } })).toBe(true);
  });

  it("is not due again 10 days after a check-in was shown", () => {
    expect(due({ lastShown: daysAgo(10) })).toBe(false);
  });

  it("is due once the interval has passed since the check-in was shown", () => {
    expect(due({ lastShown: daysAgo(90) })).toBe(true);
  });

  it("stays quiet during a snooze even when the change is old", () => {
    expect(due({ settings: { checkin_snoozed_until: new Date(now.getTime() + DAY).toISOString() }, lastShown: daysAgo(200) })).toBe(false);
  });

  it("is not due when there is no change on record", () => {
    expect(due({ lastChange: null })).toBe(false);
  });
});

describe("checkinDue after a 30-day snooze", () => {
  const later = new Date("2027-01-10T12:00:00.000Z");
  const shownDec5 = new Date("2026-12-05T12:00:00.000Z");
  const oldChange = new Date(later.getTime() - 120 * DAY);
  const snoozedUntil = (iso: string) => ({ checkin_snoozed_until: iso });

  it("is due when the snooze ended after the last check-in was shown", () => {
    expect(
      checkinDue({
        now: later,
        lastChange: oldChange,
        settings: snoozedUntil("2027-01-04T12:00:00.000Z"),
        lastShown: shownDec5,
        intervalDays: 90,
      }),
    ).toBe(true);
  });

  it("is not due before the snooze ends", () => {
    expect(
      checkinDue({
        now: new Date("2027-01-03T12:00:00.000Z"),
        lastChange: oldChange,
        settings: snoozedUntil("2027-01-04T12:00:00.000Z"),
        lastShown: shownDec5,
        intervalDays: 90,
      }),
    ).toBe(false);
  });

  it("is not due when the check-in was shown within the interval and no newer snooze exists", () => {
    expect(
      checkinDue({ now: later, lastChange: oldChange, settings: {}, lastShown: shownDec5, intervalDays: 90 }),
    ).toBe(false);
  });

  it("keeps the interval after an expired snooze that is older than the last check-in", () => {
    expect(
      checkinDue({
        now: later,
        lastChange: oldChange,
        settings: snoozedUntil("2026-11-20T12:00:00.000Z"),
        lastShown: shownDec5,
        intervalDays: 90,
      }),
    ).toBe(false);
  });
});

describe("checkinQuestion", () => {
  it("names the month of the last change in the same year", () => {
    expect(checkinQuestion(new Date("2026-09-14T00:00:00.000Z"), now)).toBe(
      "Anything new since September? A project, a role, a result?",
    );
  });

  it("adds the year when the change is from another year", () => {
    expect(checkinQuestion(new Date("2025-09-14T00:00:00.000Z"), now)).toBe(
      "Anything new since September 2025? A project, a role, a result?",
    );
  });
});

describe("CHECKIN_NEEDS_NUDGES", () => {
  it("is the text shown when nudges are off", () => {
    expect(CHECKIN_NEEDS_NUDGES).toBe("Turn nudges on to get check-ins");
  });
});

describe("checkinSnoozeUntil", () => {
  it("is 30 days after now", () => {
    expect(checkinSnoozeUntil(now)).toBe(new Date(now.getTime() + 30 * DAY).toISOString());
  });
});

describe("checkinChipOutcome", () => {
  it("snooze and off are handled by the card", () => {
    expect(checkinChipOutcome(CHECKIN_SNOOZE_CHIP)).toEqual({ kind: "snooze" });
    expect(checkinChipOutcome(CHECKIN_OFF_CHIP)).toEqual({ kind: "off" });
  });

  it("the yes chip is sent as a normal message", () => {
    expect(checkinChipOutcome(CHECKIN_YES_CHIP)).toEqual({ kind: "send", text: CHECKIN_YES_CHIP });
  });
});

describe("MemoryPatchSchema profile settings for check-ins", () => {
  it("keeps the two client-owned check-in fields", () => {
    const settings = {
      checkin: "off",
      checkin_snoozed_until: "2026-12-10T00:00:00.000Z",
    };
    const parsed = MemoryPatchSchema.safeParse({ op: "profile", settings });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.op === "profile") expect(parsed.data.settings).toEqual(settings);
  });

  it("drops checkin_last_at, which the server keeps in nudge_state", () => {
    const parsed = MemoryPatchSchema.safeParse({
      op: "profile",
      settings: { checkin: "on", checkin_last_at: "2026-11-01T08:30:00.000Z" },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.op === "profile") expect(parsed.data.settings).toEqual({ checkin: "on" });
  });

  it("rejects a bad checkin value", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", settings: { checkin: "maybe" } }).success).toBe(false);
  });

  it("rejects a snooze time that is not an ISO datetime", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", settings: { checkin_snoozed_until: "next month" } }).success).toBe(false);
  });
});
