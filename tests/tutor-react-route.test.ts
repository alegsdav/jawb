import { beforeEach, describe, expect, it, vi } from "vitest";

const runReact = vi.fn(async () => ({ nudged: false }));

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: {}, user: { id: "11111111-1111-4111-8111-111111111111" } }),
}));
vi.mock("@/lib/tutor/react", () => ({
  createReactDeps: () => ({}),
  runReact: (...args: unknown[]) => runReact(...(args as [])),
}));
vi.mock("@/lib/tutor/runtime", () => ({
  tutorErrorResponse: () => new Response(JSON.stringify({ error: "boom" }), { status: 502 }),
  tutorModel: () => "test-model",
}));

import { POST } from "@/app/api/tutor/react/route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/tutor/react", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

const good = { entry_id: "entry1", bullets: [{ bullet_id: "bullet1", text: "Built a tool" }] };

beforeEach(() => runReact.mockClear());

describe("POST /api/tutor/react", () => {
  it("a valid re-check is passed to the runtime and its result returned", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ nudged: false });
    expect(runReact).toHaveBeenCalledTimes(1);
  });

  it("an invalid body is a 400 and never reaches the runtime", async () => {
    expect((await post({ entry_id: "" })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect(runReact).not.toHaveBeenCalled();
  });

  it("a runtime failure goes through the tutor's error mapping (budget, 502, ...)", async () => {
    runReact.mockRejectedValueOnce(new Error("model down"));
    const res = await post(good);
    expect(res.status).toBe(502);
  });
});
