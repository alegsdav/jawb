import { describe, expect, it } from "vitest";
import { FIXTURE_MASTER, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";
import { buildTutorContext } from "@/lib/tutor/prompt";
import { threadNonce } from "@/lib/tutor/threadNonce";

const USER = "00000000-0000-4000-8000-000000000001";
const OTHER_USER = "00000000-0000-4000-8000-000000000002";
const JOB = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c11";
const OTHER_JOB = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c12";

describe("threadNonce", () => {
  it("is stable for the same user and job", () => {
    expect(threadNonce(USER, JOB)).toBe(threadNonce(USER, JOB));
    expect(threadNonce(USER, null)).toBe(threadNonce(USER, null));
  });

  it("is 20 hex characters", () => {
    expect(threadNonce(USER, null)).toMatch(/^[0-9a-f]{20}$/);
    expect(threadNonce(USER, JOB)).toMatch(/^[0-9a-f]{20}$/);
  });

  it("differs between the master tutor and a job", () => {
    expect(threadNonce(USER, null)).not.toBe(threadNonce(USER, JOB));
  });

  it("differs between users", () => {
    expect(threadNonce(USER, null)).not.toBe(threadNonce(OTHER_USER, null));
    expect(threadNonce(USER, JOB)).not.toBe(threadNonce(OTHER_USER, JOB));
  });

  it("differs between jobs", () => {
    expect(threadNonce(USER, JOB)).not.toBe(threadNonce(USER, OTHER_JOB));
  });
});

describe("buildTutorContext with a fixed nonce", () => {
  it("returns an identical system prompt on every turn of a conversation", () => {
    const nonce = threadNonce(USER, null);
    const input = {
      profile: { ...FIXTURE_PROFILE, settings: {} },
      daySummary: "",
      experiences: [],
      facts: [],
      master: FIXTURE_MASTER,
      history: [],
      nonce,
    };
    const first = buildTutorContext({ ...input, text: "first message" });
    const second = buildTutorContext({ ...input, text: "a later message" });
    expect(second.system).toBe(first.system);
    expect(first.nonce).toBe(nonce);
  });
});
