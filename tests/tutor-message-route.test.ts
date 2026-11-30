import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: {}, user: { id: "11111111-1111-4111-8111-111111111111" } }),
}));
vi.mock("@/lib/tutor/runtimeStore", () => ({ createSupabaseTutorDeps: () => ({}) }));
vi.mock("@/lib/tutor/runtime", () => ({
  runTutorTurn: async () => new Response("ok"),
  tutorErrorResponse: () => new Response("err", { status: 500 }),
  tutorModel: () => "test-model",
}));

import { POST } from "@/app/api/tutor/message/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/tutor/message", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => vi.clearAllMocks());

describe("POST /api/tutor/message: 400 messages say what is wrong", () => {
  it("an empty message asks for one", async () => {
    const res = await post({ text: "" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Write a message first." });
  });

  it("a message over 2,000 characters says so", async () => {
    const res = await post({ text: "a".repeat(2001) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That message is too long (2,000 characters max)." });
  });

  it("any other invalid request (an unknown chip) is reported as invalid", async () => {
    const res = await post({ text: "hi", chip: "not-a-chip" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That request isn't valid." });
  });

  it("a valid message is passed to the runtime", async () => {
    const res = await post({ text: "hi" });
    expect(res.status).toBe(200);
  });
});
