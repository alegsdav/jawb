import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string }, supabase: null as unknown }));

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: h.supabase, user: h.user }),
}));

import { GET } from "@/app/api/tutor/thread/route";

/** A Supabase query stand-in: every call returns the chain, and awaiting it gives `result`. */
function chain(result: { data?: unknown; error?: unknown }) {
  const p = Promise.resolve({ data: null, error: null, ...result });
  const q: unknown = new Proxy({}, { get: (_t, key) => (key === "then" ? p.then.bind(p) : () => q) });
  return q;
}

beforeEach(() => {
  h.user = { id: "11111111-1111-4111-8111-111111111111" };
  h.supabase = { from: () => chain({ data: [] }) };
});

const threadReq = (query: string) => new Request(`http://x/api/tutor/thread?${query}`);

describe("GET /api/tutor/thread?before=", () => {
  it("a page before a stored timestamp (with its +00:00 offset) is answered, not 400", async () => {
    const res = await GET(threadReq(`limit=50&before=${encodeURIComponent("2026-11-30T21:11:01.372596+00:00")}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [], has_more: false });
  });

  it("the cursor a raw query string turned into a space is still read as the offset", async () => {
    const res = await GET(threadReq("limit=50&before=2026-11-30T21:11:01.372596+00:00"));
    expect(res.status).toBe(200);
  });

  it("a cursor that is not a timestamp is still 400", async () => {
    const res = await GET(threadReq("before=not-a-date"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid thread query." });
  });

  it("401 when nobody is signed in", async () => {
    h.user = null;
    expect((await GET(threadReq("limit=5"))).status).toBe(401);
  });
});
