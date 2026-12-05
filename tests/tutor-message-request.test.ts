import { describe, expect, it } from "vitest";
import { MessageRequestSchema, PAGE_COUNT_MAX } from "@/lib/tutor/api-contract";
import { tutorSendBody } from "@/lib/tutor/useTutor";
import { MASTER_SCOPE } from "@/lib/tutor/types";

const JOB_SCOPE = { kind: "job" as const, job_id: "00000000-0000-4000-8000-000000000001" };

describe("MessageRequestSchema pages", () => {
  const base = { text: "Cut the copy" };

  it("accepts a whole page count of 2", () => {
    expect(MessageRequestSchema.safeParse({ ...base, pages: 2 }).success).toBe(true);
  });

  it("rejects 0 and 2.5", () => {
    expect(MessageRequestSchema.safeParse({ ...base, pages: 0 }).success).toBe(false);
    expect(MessageRequestSchema.safeParse({ ...base, pages: 2.5 }).success).toBe(false);
  });

  it("rejects a count above the maximum and accepts it at the maximum", () => {
    expect(MessageRequestSchema.safeParse({ ...base, pages: PAGE_COUNT_MAX + 1 }).success).toBe(false);
    expect(MessageRequestSchema.safeParse({ ...base, pages: PAGE_COUNT_MAX }).success).toBe(true);
  });

  it("still accepts a message without pages", () => {
    expect(MessageRequestSchema.safeParse(base).success).toBe(true);
  });
});

describe("tutorSendBody", () => {
  it("sends the page count on a job scope when it is a finite number of at least 1", () => {
    expect(tutorSendBody({}, JOB_SCOPE, 2)).toEqual({ pages: 2 });
    expect(tutorSendBody({ chip: "cut" }, JOB_SCOPE, 3)).toEqual({ chip: "cut", pages: 3 });
  });

  it("leaves out the page count when it is missing, below 1, or not finite", () => {
    expect(tutorSendBody({}, JOB_SCOPE)).toEqual({});
    expect(tutorSendBody({}, JOB_SCOPE, 0)).toEqual({});
    expect(tutorSendBody({}, JOB_SCOPE, Number.NaN)).toEqual({});
    expect(tutorSendBody({}, JOB_SCOPE, Number.POSITIVE_INFINITY)).toEqual({});
  });

  it("never sends a page count on the master scope", () => {
    expect(tutorSendBody({ chip: "fit_page" }, MASTER_SCOPE, 2)).toEqual({ chip: "fit_page" });
  });

  it("clamps a count above the server maximum so the message still sends", () => {
    expect(tutorSendBody({}, JOB_SCOPE, PAGE_COUNT_MAX + 5)).toEqual({ pages: PAGE_COUNT_MAX });
    expect(MessageRequestSchema.safeParse({ text: "x", ...tutorSendBody({}, JOB_SCOPE, 40) }).success).toBe(true);
  });

  it("keeps focus only when it names a bullet or an entry", () => {
    expect(tutorSendBody({ focus: { bullet_id: "b1" } }, JOB_SCOPE, 2)).toEqual({ focus: { bullet_id: "b1" }, pages: 2 });
    expect(tutorSendBody({ focus: {} }, JOB_SCOPE, 2)).toEqual({ pages: 2 });
    expect(tutorSendBody({ focus: null }, JOB_SCOPE)).toEqual({});
  });
});
