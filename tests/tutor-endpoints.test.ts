import { describe, expect, it } from "vitest";
import { tutorEndpoints, MESSAGE_API, ONBOARD_API, THREAD_API } from "@/lib/tutor/useTutor";
import { MASTER_SCOPE } from "@/lib/tutor/types";

describe("tutorEndpoints", () => {
  it("master scope uses the master routes unchanged", () => {
    const e = tutorEndpoints(MASTER_SCOPE);
    expect(e.message).toBe(MESSAGE_API);
    expect(e.thread).toBe(THREAD_API);
    expect(e.thread).toBe("/api/tutor/thread?limit=50");
    expect(e.opener).toBe(ONBOARD_API);
    expect(e.earlier("2026-11-30T09:00:00+00:00")).toBe("/api/tutor/thread?limit=50&before=2026-11-30T09%3A00%3A00%2B00%3A00");
  });

  it("job scope uses the job routes for one job", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const e = tutorEndpoints({ kind: "job", job_id: id });
    expect(e).toEqual({
      message: `/api/tutor/job/${id}/message`,
      thread: `/api/tutor/job/${id}/thread?limit=50`,
      earlier: expect.any(Function),
      opener: `/api/tutor/job/${id}/opener`,
    });
    expect(e.earlier("2026-11-30T09:00:00+00:00")).toBe(
      `/api/tutor/job/${id}/thread?limit=50&before=2026-11-30T09%3A00%3A00%2B00%3A00`,
    );
  });

  it("encodes the job id and the before value", () => {
    const e = tutorEndpoints({ kind: "job", job_id: "a/b ?c" });
    expect(e.message).toBe("/api/tutor/job/a%2Fb%20%3Fc/message");
    expect(e.thread).toBe("/api/tutor/job/a%2Fb%20%3Fc/thread?limit=50");
    expect(e.opener).toBe("/api/tutor/job/a%2Fb%20%3Fc/opener");
    expect(e.earlier("x&y")).toBe("/api/tutor/job/a%2Fb%20%3Fc/thread?limit=50&before=x%26y");
  });

  it("master and a job never share a route", () => {
    const master = tutorEndpoints(MASTER_SCOPE);
    const job = tutorEndpoints({ kind: "job", job_id: "j1" });
    expect(job.message).not.toBe(master.message);
    expect(job.thread).not.toBe(master.thread);
    expect(job.opener).not.toBe(master.opener);
  });
});
