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
    listThread: vi.fn(async () => ({ messages: [], has_more: false })),
    maybePostCheckin: vi.fn(async () => {}),
    runTutorTurn: vi.fn(async () => new Response("ok")),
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
  listThread: h.listThread,
}));
vi.mock("@/lib/tutor/checkinServer", () => ({ maybePostCheckin: h.maybePostCheckin }));
vi.mock("@/lib/tutor/runtime", () => ({
  runTutorTurn: h.runTutorTurn,
  tutorErrorResponse: () => new Response("err", { status: 500 }),
  tutorModel: () => "test-model",
}));

import { POST } from "@/app/api/tutor/job/[id]/message/route";
import { GET } from "@/app/api/tutor/job/[id]/thread/route";

const JOB_ID = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c11";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (id: string, body: unknown) =>
  POST(new Request(`http://x/api/tutor/job/${id}/message`, { method: "POST", body: JSON.stringify(body) }), params(id));
const get = (id: string, query = "") => GET(new Request(`http://x/api/tutor/job/${id}/thread${query}`), params(id));

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: "11111111-1111-4111-8111-111111111111" };
  h.assertJobExists.mockImplementation(async () => {});
});

describe("POST /api/tutor/job/[id]/message", () => {
  it("answers 401 when no one is signed in", async () => {
    h.user = null;
    const res = await post(JOB_ID, { text: "hi" });
    expect(res.status).toBe(401);
    expect(h.runTutorTurn).not.toHaveBeenCalled();
  });

  it("answers 400 when the job id is not a uuid", async () => {
    const res = await post("not-a-job", { text: "hi" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Which job? Reload the page and try again." });
    expect(h.runTutorTurn).not.toHaveBeenCalled();
  });

  it("answers 400 for an empty message, with the master route's message", async () => {
    const res = await post(JOB_ID, { text: "" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Write a message first." });
  });

  it("answers 404 when the job is not the student's or does not exist", async () => {
    h.assertJobExists.mockImplementation(async () => {
      throw new h.JobNotFoundError();
    });
    const res = await post(JOB_ID, { text: "hi" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "That job wasn't found." });
    expect(h.runTutorTurn).not.toHaveBeenCalled();
  });

  it("answers 409 before saving anything when the job has no copy yet", async () => {
    h.assertJobExists.mockImplementation(async () => {
      throw new h.JobCopyMissingError();
    });
    const res = await post(JOB_ID, { text: "hi" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This job's resume isn't set up yet. Reload the job page and try again." });
    expect(h.runTutorTurn).not.toHaveBeenCalled();
  });

  it("runs the turn in job scope for that job", async () => {
    const res = await post(JOB_ID, { text: "hi" });
    expect(res.status).toBe(200);
    expect(h.createDeps).toHaveBeenCalledWith(expect.anything(), h.user!.id, { kind: "job", job_id: JOB_ID });
    expect(h.runTutorTurn).toHaveBeenCalledWith(expect.anything(), { text: "hi" }, "test-model", expect.anything());
  });
});

describe("GET /api/tutor/job/[id]/thread", () => {
  it("answers 401 when no one is signed in", async () => {
    h.user = null;
    const res = await get(JOB_ID);
    expect(res.status).toBe(401);
  });

  it("answers 400 when the job id is not a uuid", async () => {
    const res = await get("not-a-job");
    expect(res.status).toBe(400);
    expect(h.listThread).not.toHaveBeenCalled();
  });

  it("reads the job's thread only, and never posts a check-in", async () => {
    const res = await get(JOB_ID, "?limit=10");
    expect(res.status).toBe(200);
    expect(h.listThread).toHaveBeenCalledWith(expect.anything(), { limit: 10 }, { kind: "job", job_id: JOB_ID });
    expect(h.maybePostCheckin).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ messages: [], has_more: false });
  });
});
