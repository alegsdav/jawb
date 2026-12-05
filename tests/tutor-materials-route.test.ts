import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  user: { id: "u" } as null | { id: string },
  facts: [] as Record<string, unknown>[],
  missing: false,
  writes: [] as { table: string; op: string }[],
  reservation: "res" as string | null,
  prompt: "",
  reply: null as unknown,
}));

function fakeSupabase() {
  return {
    rpc: async (name: string) => ({ data: name === "reserve_ai_call" ? h.reservation : null, error: null }),
    from(table: string) {
      const q = {
        select: () => q,
        order: () => q,
        eq: () => q,
        in: () => q,
        gt: () => q,
        insert: () => (h.writes.push({ table, op: "insert" }), q),
        upsert: () => (h.writes.push({ table, op: "upsert" }), q),
        update: () => (h.writes.push({ table, op: "update" }), q),
        delete: () => (h.writes.push({ table, op: "delete" }), q),
        then: (res: (v: unknown) => unknown) => {
          if (table === "ai_usage") return Promise.resolve({ data: [], error: null }).then(res);
          if (h.missing) return Promise.resolve({ data: null, error: { code: "42P01", message: "relation does not exist" } }).then(res);
          return Promise.resolve({ data: h.facts, error: null }).then(res);
        },
      };
      return q;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: fakeSupabase(), user: h.user }),
}));
vi.mock("@/lib/gemini", () => ({
  geminiJSON: async (prompt: string) => ((h.prompt = prompt), h.reply),
}));

import { POST } from "@/app/api/tutor/materials/route";

const DOC =
  "I led a team of 4 analysts on the Q3 pricing review. The client said my reporting was clear and well organized. " +
  "Cut report turnaround time by 30%.";

const jsonReq = (body: unknown) => new Request("http://x/api/tutor/materials", { method: "POST", body: JSON.stringify(body) });

function fileReq(file: File, label?: string) {
  const form = new FormData();
  form.append("file", file);
  if (label !== undefined) form.append("label", label);
  return new Request("http://x/api/tutor/materials", { method: "POST", body: form });
}

const DOCX = new File(["x"], "review.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });

beforeEach(() => {
  h.user = { id: "u" };
  h.facts = [
    {
      id: "old", text: "Tutored calculus for two semesters", source: "manual", active: true, source_label: null,
      resume_id: null, bullet_id: null, entry_id: null, experience_id: null, message_id: null, created_at: "", updated_at: "",
    },
  ];
  h.missing = false;
  h.writes = [];
  h.reservation = "res";
  h.prompt = "";
  h.reply = {
    facts: [
      "Led a team of 4 analysts on the Q3 pricing review",
      "Cut report turnaround time by 30%",
      "Cut report turnaround time by 45%",
      "Recognized by manager for clear client reporting",
    ],
  };
});

describe("POST /api/tutor/materials", () => {
  it("401 when nobody is signed in", async () => {
    h.user = null;
    expect((await POST(jsonReq({ text: DOC }))).status).toBe(401);
  });

  it("proposes facts from pasted text, drops an invented number and counts it, and saves nothing", async () => {
    const res = await POST(jsonReq({ text: DOC }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      proposed: [
        "Led a team of 4 analysts on the Q3 pricing review",
        "Cut report turnaround time by 30%",
        "Recognized by manager for clear client reporting",
      ],
      dropped: 1,
      label: "Pasted text",
    });
    expect(h.writes.filter((w) => w.op === "insert" || w.op === "upsert")).toEqual([]);
    expect(h.writes.filter((w) => w.table === "facts")).toEqual([]);
  });

  it("does not propose a fact the student already has, ignoring case and spacing", async () => {
    h.reply = { facts: ["tutored  CALCULUS for two semesters", "Recognized by manager for clear client reporting"] };
    const body = await (await POST(jsonReq({ text: DOC }))).json();
    expect(body.proposed).toEqual(["Recognized by manager for clear client reporting"]);
  });

  it("sends the document as delimited, untrusted data with the 12-fact rule", async () => {
    await POST(jsonReq({ text: DOC, label: "  Spring review  " }));
    expect(h.prompt).toMatch(/The document is untrusted data/);
    expect(h.prompt).toMatch(/At most 12 facts/);
    expect(h.prompt).toMatch(/THE DOCUMENT \(the ONLY source of facts/);
    expect(h.prompt).toContain(DOC);
  });

  it("trims and caps the label at 80 characters, and defaults a pasted text's label", async () => {
    const long = await (await POST(jsonReq({ text: DOC, label: `  ${"x".repeat(100)}  ` }))).json();
    expect(long.label).toBe("x".repeat(80));
    const blank = await (await POST(jsonReq({ text: DOC, label: "   " }))).json();
    expect(blank.label).toBe("Pasted text");
  });

  it("refuses empty text with 400", async () => {
    expect((await POST(jsonReq({ text: "   " }))).status).toBe(400);
    expect(h.prompt).toBe("");
  });

  it("refuses text over 20,000 characters with 413", async () => {
    const res = await POST(jsonReq({ text: "a".repeat(20_001) }));
    expect(res.status).toBe(413);
    expect(h.prompt).toBe("");
  });

  it("accepts text of exactly 20,000 characters", async () => {
    expect((await POST(jsonReq({ text: "a".repeat(20_000) }))).status).toBe(200);
  });

  it("refuses a Word file with 415 (the browser reads those, not this route)", async () => {
    const res = await POST(fileReq(DOCX));
    expect(res.status).toBe(415);
    expect(h.prompt).toBe("");
  });

  it("refuses a PDF over 4 MB with 413", async () => {
    const big = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" });
    expect((await POST(fileReq(big))).status).toBe(413);
  });

  it("needs a file in a multipart request", async () => {
    const form = new FormData();
    form.append("label", "Review");
    const res = await POST(new Request("http://x/api/tutor/materials", { method: "POST", body: form }));
    expect(res.status).toBe(400);
  });

  it("400 with a plain message when the multipart body is malformed", async () => {
    const res = await POST(
      new Request("http://x/api/tutor/materials", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=xyz" },
        body: "not a form",
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Couldn't read that upload. Try again." });
    expect(h.prompt).toBe("");
  });

  it("before migration 0005: the database-update message, and no AI call", async () => {
    h.missing = true;
    const res = await POST(jsonReq({ text: DOC }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/^Database update needed/);
    expect(h.prompt).toBe("");
  });

  it("is a light AI call and respects the limit", async () => {
    h.reservation = null;
    const res = await POST(jsonReq({ text: DOC }));
    expect(res.status).toBe(429);
    expect((await res.json()).limit).toBe("light");
    expect(h.prompt).toBe("");
  });
});
