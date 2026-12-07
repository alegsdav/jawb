import { afterEach, describe, expect, it } from "vitest";
import { addDays, applyDates, daysUntil, deadlineLabel, localToday, shortDate } from "@/lib/dates";

describe("dates", () => {
  const tz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tz;
  });

  it("applyDates uses the local day, not UTC (US evening)", () => {
    process.env.TZ = "America/Los_Angeles";
    const evening = new Date("2026-11-14T03:30:00Z");
    expect(evening.toISOString().slice(0, 10)).toBe("2026-11-14");
    expect(localToday(evening)).toBe("2026-11-13");
    expect(applyDates(evening)).toEqual({ date_applied: "2026-11-13", follow_up_date: "2026-11-23" });
  });

  it("adds calendar days across DST and month ends", () => {
    process.env.TZ = "America/New_York";
    expect(addDays("2026-03-05", 10)).toBe("2026-03-15");
    expect(addDays("2026-10-28", 10)).toBe("2026-11-07");
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
  });

  it("counts whole days until a date", () => {
    expect(daysUntil("2026-11-20", "2026-11-13")).toBe(7);
    expect(daysUntil("2026-11-12", "2026-11-13")).toBe(-1);
  });

  it("labels a deadline, adding the year only when it is not this year", () => {
    expect(deadlineLabel(null, "2026-06-01")).toBe("Deadline");
    expect(deadlineLabel("2026-12-12", "2026-06-01")).toBe(`Deadline · ${shortDate("2026-12-12")}`);
    expect(deadlineLabel("2026-12-12", "2026-06-01")).not.toMatch(/2026/);
    expect(deadlineLabel("2027-01-04", "2026-06-01")).toBe(`Deadline · ${shortDate("2027-01-04", true)}`);
    expect(deadlineLabel("2027-01-04", "2026-06-01")).toMatch(/2027/);
  });
});
