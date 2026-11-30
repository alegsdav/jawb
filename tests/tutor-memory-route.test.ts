import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string }, supabase: null as unknown }));

/** A Supabase query stand-in: every call returns the chain, and awaiting it gives `result`. */
function chain(result: { data?: unknown; error?: unknown }) {
  const p = Promise.resolve({ data: null, error: null, ...result });
  const q: unknown = new Proxy(
    {},
    { get: (_t, key) => (key === "then" ? p.then.bind(p) : () => q) },
  );
  return q;
}

const MISSING = { code: "42P01", message: 'relation "public.experiences" does not exist' };
const HINT = "Run supabase/migrations/0012_tutor.sql first.";
const FACT_ID = "11111111-1111-4111-8111-aaaaaaaaaaaa";

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: h.supabase, user: h.user }),
}));

import { DELETE, GET, PATCH } from "@/app/api/tutor/memory/route";
import { POST as UNDO } from "@/app/api/tutor/facts/[id]/undo/route";

const patchReq = (body: unknown) => new Request("http://x/api/tutor/memory", { method: "PATCH", body: JSON.stringify(body) });
const undoReq = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  h.user = { id: "11111111-1111-4111-8111-111111111111" };
  h.supabase = { from: () => chain({ error: MISSING }) };
});

describe("GET /api/tutor/memory", () => {
  it("401 when nobody is signed in", async () => {
    h.user = null;
    expect((await GET()).status).toBe(401);
  });

  it("503 with the migration hint when the 0012 tables are missing", async () => {
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: HINT });
  });
});

describe("PATCH /api/tutor/memory", () => {
  it("401 when nobody is signed in", async () => {
    h.user = null;
    expect((await PATCH(patchReq({ op: "profile", summary: "x" }))).status).toBe(401);
  });

  it("400 for a body that is not a valid patch", async () => {
    const res = await PATCH(patchReq({ op: "fact.delete", id: "not-a-uuid" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That change isn't valid." });
  });

  it("503 with the migration hint when the tables are missing", async () => {
    const res = await PATCH(patchReq({ op: "profile", summary: "x" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: HINT });
  });
});

describe("DELETE /api/tutor/memory", () => {
  const del = (body: unknown) => new Request("http://x", { method: "DELETE", body: JSON.stringify(body) });

  it("400 without the typed confirmation", async () => {
    expect((await DELETE(del({ confirm: "yes" }))).status).toBe(400);
  });

  it("503 with the migration hint when the tables are missing", async () => {
    const res = await DELETE(del({ confirm: "DELETE" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: HINT });
  });
});

describe("POST /api/tutor/facts/[id]/undo", () => {
  it("401 when nobody is signed in", async () => {
    h.user = null;
    expect((await UNDO(undoReq({}), params(FACT_ID))).status).toBe(401);
  });

  it("400 for an empty previous_text", async () => {
    expect((await UNDO(undoReq({ previous_text: "" }), params(FACT_ID))).status).toBe(400);
  });

  it("404 for a fact that is not the student's", async () => {
    h.supabase = { from: () => chain({ data: null }) };
    expect((await UNDO(undoReq({}), params(FACT_ID))).status).toBe(404);
  });

  it("503 with the migration hint when the tables are missing", async () => {
    const res = await UNDO(undoReq({}), params(FACT_ID));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: HINT });
  });
});
