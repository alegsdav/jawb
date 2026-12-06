import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Resume } from "@/lib/types";

const h = vi.hoisted(() => ({
  updateError: null as null | { message: string },
  updates: [] as { table: string; values: Record<string, unknown>; ifUpdatedAt: unknown; matched: boolean }[],
  gemini: { json: null as unknown, text: "", prompt: "" },
  facts: [] as Record<string, unknown>[],
  job: {} as Record<string, unknown>,
  before: null as null | (() => void),
  reservation: "res1" as string | null,
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
}));
let clock = 1;
const freshJob = () => ({
  id: "j1", title: "Intern", company: "Acme", location: "NYC", description: "Founded in 2010, 50 engineers.", analysis: null, updated_at: "t1",
});

const tailored: Resume = {
  version: 2,
  header: { name: "Ann", contact: "" },
  sections: [
    {
      id: "s",
      title: "Experience",
      items: [{ id: "i", title: "Acme", subtitle: "", location: "", dates: "", bullets: [{ id: "b1", text: "Built a tool for 300 students" }] }],
    },
  ],
};

function fakeSupabase() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcs.push({ name, args });
      return { data: name === "reserve_ai_call" ? h.reservation : null, error: null };
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | null = null;
      const b = {
        select: () => b,
        update: (v: Record<string, unknown>) => ((values = v), b),
        eq: (k: string, v: unknown) => ((filters[k] = v), b),
        maybeSingle: () => b,
        single: () => b,
        in: () => b,
        gt: () => b,
        order: () => b,
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
          let out: unknown;
          if (values) {
            const run = h.before;
            h.before = null;
            run?.();
            const matched = !h.updateError && filters.updated_at === h.job.updated_at;
            h.updates.push({ table, values, ifUpdatedAt: filters.updated_at, matched });
            if (matched) Object.assign(h.job, values, { updated_at: `t${++clock}` });
            out = { data: h.updateError ? null : matched ? [{ updated_at: h.job.updated_at }] : [], error: h.updateError };
          } else if (table === "ai_usage") {
            out = { data: [], error: null };
          } else if (table === "facts") {
            out = { data: h.facts, error: null };
          } else if (table === "jobs") {
            out = { data: { ...h.job }, error: null };
          } else if (filters.is_master) {
            out = { data: { content: { ...tailored, facts: ["Saved $1,200 a month (re: savings?)"] } }, error: null };
          } else {
            out = { data: { content: tailored }, error: null };
          }
          return Promise.resolve(out).then(res, rej);
        },
      };
      return b;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  requireUser: async () => ({ supabase: fakeSupabase(), user: { id: "u", email: "a@b.c" } }),
}));
vi.mock("@/lib/gemini", () => ({
  geminiJSON: async (prompt: string) => ((h.gemini.prompt = prompt), h.gemini.json),
  geminiText: async (prompt: string) => ((h.gemini.prompt = prompt), h.gemini.text),
}));

const fact = (text: string, over: Record<string, unknown> = {}) => ({
  id: `f-${text}`, text, source: "legacy", active: true, resume_id: null, bullet_id: null, entry_id: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", ...over,
});

import { POST as coverLetter } from "@/app/api/cover-letter/route";

const req = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  h.updateError = null;
  h.updates = [];
  h.job = freshJob();
  h.before = null;
  h.reservation = "res1";
  h.rpcs = [];
  h.facts = [fact("Saved $1,200 a month (re: savings?)")];
});

describe("POST /api/cover-letter", () => {
  it("replaces invented numbers; posting numbers only where the letter restates the posting", async () => {
    h.gemini.text =
      "Dear [Hiring Manager],\n\nAcme was founded in 2010 and has 50 engineers. I built a tool for 300 students and grew it 5x to 2,000 users. I'd join 50 engineers who ship weekly.";
    const res = await coverLetter(req({ jobId: "j1" }));
    const body = await res.json();
    expect(body.cover_letter).toBe(
      "Dear [Hiring Manager],\n\nAcme was founded in 2010 and has 50 engineers. I built a tool for 300 students and grew it [N]x to [N2] users. I'd join [N3] engineers who ship weekly.",
    );
    expect(body.saved).toBe(true);
    expect(h.updates.map((u) => [u.ifUpdatedAt, u.matched])).toEqual([["t1", true]]);
  });

  it("doesn't overwrite a row changed meanwhile: saved: false, the page autosaves the letter", async () => {
    h.gemini.text = "Dear [Hiring Manager],\n\nThanks.";
    h.before = () => Object.assign(h.job, { cover_letter: "edited on the phone", updated_at: "t-phone" });
    const body = await (await coverLetter(req({ jobId: "j1" }))).json();
    expect(body.saved).toBe(false);
    expect(body.cover_letter).toBe("Dear [Hiring Manager],\n\nThanks.");
    expect(h.job.cover_letter).toBe("edited on the phone");
  });
});

describe("AI usage limits on these routes", () => {
  it("over the limit: 429 with a plain message, the AI isn't called and nothing is saved", async () => {
    h.reservation = null;
    const letter = await coverLetter(req({ jobId: "j1" }));
    expect(letter.status).toBe(429);
    expect((await letter.json()).error).toMatch(/quick AI actions per hour/);
    expect(h.updates).toHaveLength(0);
  });
});

describe("facts from the facts table", () => {
  it("only active facts reach the prompt, minus any that read exactly like a bullet on this resume", async () => {
    h.facts = [
      fact("Saved $1,200 a month (re: savings?)"),
      fact("Grew sign-ups by [X%]", { active: false }),
      fact("built a tool for 300 students", { source: "resume" }),
      fact("Fluent in Spanish", { source: "manual" }),
    ];
    h.gemini.text = "Dear [Hiring Manager],\n\nThanks.";
    await coverLetter(req({ jobId: "j1" }));
    expect(h.gemini.prompt).toContain("- Saved $1,200 a month");
    expect(h.gemini.prompt).toContain("- Fluent in Spanish");
    expect(h.gemini.prompt).not.toContain("Grew sign-ups");
    expect(h.gemini.prompt).not.toContain("- built a tool for 300 students");
  });

  it("the cover letter uses active facts as candidate numbers", async () => {
    h.facts = [fact("Mentored 12 first-years"), fact("Raised [$X] for the club", { active: false })];
    h.gemini.text = "Dear [Hiring Manager],\n\nI mentored 12 first-years and raised $900.";
    const body = await (await coverLetter(req({ jobId: "j1" }))).json();
    expect(body.cover_letter).toBe("Dear [Hiring Manager],\n\nI mentored 12 first-years and raised [$X].");
  });
});
