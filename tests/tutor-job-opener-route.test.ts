import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  class JobNotFoundError extends Error {
    constructor() {
      super("That job wasn't found.");
      this.name = "JobNotFoundError";
    }
  }
  class JobCopyMissingError extends Error {
    constructor() {
      super("This job's resume isn't set up yet. Reload the job page and try again.");
      this.name = "JobCopyMissingError";
    }
  }
  return {
    JobNotFoundError,
    JobCopyMissingError,
    user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
    assertJobExists: vi.fn(async () => {}),
    createDeps: vi.fn(() => ({})),
    runJobOpener: vi.fn(async () => ({ message: { id: "m1" } })),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: {}, user: h.user }),
}));
vi.mock("@/lib/tutor/runtimeStore", () => ({
  JobNotFoundError: h.JobNotFoundError,
  JobCopyMissingError: h.JobCopyMissingError,
  assertJobExists: h.assertJobExists,
  createSupabaseTutorDeps: h.createDeps,
}));
vi.mock("@/lib/tutor/runtime", () => ({
  runJobOpener: h.runJobOpener,
  tutorErrorResponse: () => new Response("err", { status: 500 }),
  tutorModel: () => "test-model",
}));

import { POST } from "@/app/api/tutor/job/[id]/opener/route";

const JOB_ID = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c11";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (id: string) => POST(new Request(`http://x/api/tutor/job/${id}/opener`, { method: "POST" }), params(id));
const postWith = (id: string, body: unknown) =>
  POST(new Request(`http://x/api/tutor/job/${id}/opener`, { method: "POST", body: JSON.stringify(body) }), params(id));

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: "11111111-1111-4111-8111-111111111111" };
  h.assertJobExists.mockImplementation(async () => {});
});

describe("POST /api/tutor/job/[id]/opener", () => {
  it("answers 401 when no one is signed in", async () => {
    h.user = null;
    const res = await post(JOB_ID);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Not signed in" });
    expect(h.runJobOpener).not.toHaveBeenCalled();
  });

  it("answers 400 when the job id is not a uuid", async () => {
    const res = await post("not-a-job");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Which job? Reload the page and try again." });
    expect(h.runJobOpener).not.toHaveBeenCalled();
  });

  it("answers 404 when the job is not the student's or does not exist", async () => {
    h.assertJobExists.mockImplementation(async () => {
      throw new h.JobNotFoundError();
    });
    const res = await post(JOB_ID);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "That job wasn't found." });
    expect(h.runJobOpener).not.toHaveBeenCalled();
  });

  it("answers 409 when the job has no copy yet", async () => {
    h.assertJobExists.mockImplementation(async () => {
      throw new h.JobCopyMissingError();
    });
    const res = await post(JOB_ID);
    expect(res.status).toBe(409);
    expect(h.runJobOpener).not.toHaveBeenCalled();
  });

  it("runs the opener in job scope for that job and returns the message", async () => {
    const res = await post(JOB_ID);
    expect(res.status).toBe(200);
    expect(h.createDeps).toHaveBeenCalledWith(expect.anything(), h.user!.id, { kind: "job", job_id: JOB_ID });
    expect(h.runJobOpener).toHaveBeenCalledWith(expect.anything(), "test-model", undefined);
    expect(await res.json()).toEqual({ message: { id: "m1" } });
  });

  it("passes the page count from the body to the opener", async () => {
    const res = await postWith(JOB_ID, { pages: 2 });
    expect(res.status).toBe(200);
    expect(h.runJobOpener).toHaveBeenCalledWith(expect.anything(), "test-model", 2);
  });

  it("answers 400 when the page count is not a whole number from 1 to the cap", async () => {
    for (const pages of [0, 2.5, 21, "2"]) {
      const res = await postWith(JOB_ID, { pages });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "That request isn't valid." });
    }
    expect(h.runJobOpener).not.toHaveBeenCalled();
  });

  it("answers 400 on a body that isn't JSON, and treats an empty body as no page count", async () => {
    const bad = await POST(new Request(`http://x/api/tutor/job/${JOB_ID}/opener`, { method: "POST", body: "{pages:2" }), params(JOB_ID));
    expect(bad.status).toBe(400);
    expect(h.runJobOpener).not.toHaveBeenCalled();
    const empty = await post(JOB_ID);
    expect(empty.status).toBe(200);
    expect(h.runJobOpener).toHaveBeenCalledWith(expect.anything(), "test-model", undefined);
  });
});
