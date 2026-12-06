import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Resume } from "@/lib/types";

const JOB = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";

const h = vi.hoisted(() => ({
  jobs: {} as Record<string, Record<string, unknown>>,
  listError: null as null | { message: string },
  tailoring: null as null | Record<string, unknown>,
  tailoringError: null as null | { code?: string; message: string },
  gemini: { text: "", prompt: "" },
  facts: [] as Record<string, unknown>[],
  reservation: "res1" as string | null,
  updates: [] as { id: string; values: Record<string, unknown>; matched: boolean }[],
}));

const tailored: Resume = {
  version: 2,
  header: { name: "Ann", contact: "" },
  sections: [
    {
      id: "s",
      title: "Experience",
      items: [{ id: "i", title: "Acme", subtitle: "", location: "", dates: "", bullets: [{ id: "b1", text: "Built a sales dashboard in Excel" }] }],
    },
  ],
};

function fakeSupabase() {
  return {
    rpc: async (name: string) => ({ data: name === "reserve_ai_call" ? h.reservation : null, error: null }),
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | null = null;
      let list = false;
      let excluded: string | null = null;
      const b = {
        select: () => b,
        update: (v: Record<string, unknown>) => ((values = v), b),
        eq: (k: string, v: unknown) => ((filters[k] = v), b),
        neq: (k: string, v: unknown) => (k === "id" && (excluded = String(v)), b),
        not: () => b,
        order: () => b,
        limit: () => ((list = true), b),
        maybeSingle: () => b,
        single: () => b,
        in: () => b,
        gt: () => b,
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
          let out: unknown;
          if (values) {
            const id = String(filters.id);
            const job = h.jobs[id];
            const matched = !!job && filters.updated_at === job.updated_at;
            h.updates.push({ id, values, matched });
            if (matched) Object.assign(job, values, { updated_at: `t${h.updates.length}` });
            out = { data: matched ? [{ updated_at: job.updated_at }] : [], error: null };
          } else if (table === "ai_usage") {
            out = { data: [], error: null };
          } else if (table === "facts") {
            out = { data: h.facts, error: null };
          } else if (table === "job_tailoring") {
            out = { data: h.tailoringError ? null : h.tailoring, error: h.tailoringError };
          } else if (table === "jobs" && list) {
            out = h.listError
              ? { data: null, error: h.listError }
              : { data: Object.values(h.jobs).filter((j) => j.id !== excluded && j.cover_letter), error: null };
          } else if (table === "jobs") {
            out = { data: h.jobs[String(filters.id)] ? { ...h.jobs[String(filters.id)] } : null, error: null };
          } else if (filters.is_master) {
            out = { data: { content: tailored }, error: null };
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
  geminiText: async (prompt: string) => ((h.gemini.prompt = prompt), h.gemini.text),
  geminiJSON: async () => null,
}));

import { POST as coverLetter } from "@/app/api/cover-letter/route";
import { postingHash } from "@/lib/posting/breakdown";

const LETTER = `Dear [Hiring Manager],

I spent two summers building data pipelines for a regional logistics company and cut the nightly report from six hours to forty minutes. That work taught me to measure a change before I trust it and to explain the result to people who never read SQL.

Acme's graduate program looks for analysts who move between code and the business questions behind it. I want to work on the team that sets pricing models, where a small gain in forecasting shows up on the revenue line within a quarter.

I would welcome a conversation about the role and can start in June.

Sincerely,
Ann`;

const breakdown = {
  version: 1,
  overview: "Data analyst intern",
  requirements: [
    { id: "r1", kind: "qualification", text: "Comfortable writing SQL reports", weight: "must", order: 0, repeated: false },
    { id: "r2", kind: "responsibility", text: "Explain findings to non-technical teams", weight: "nice", order: 1, repeated: false },
  ],
  screening_terms: [],
  source_hash: postingHash("Founded in 2010."),
  created_at: "2026-01-01T00:00:00.000Z",
};

const matchMap = {
  version: 1,
  requirements: [
    { requirement_id: "r1", status: "matched", evidence: [{ kind: "bullet", bullet_id: "b1" }, { kind: "fact", fact_id: "f1" }], on_page: true, reason: "r" },
    { requirement_id: "r2", status: "partial", evidence: [{ kind: "fact", fact_id: "f2" }], on_page: true, reason: "r" },
  ],
  bullets: [],
  inputs_hash: "x",
  created_at: "2026-01-01T00:00:00.000Z",
};

const fact = (id: string, text: string) => ({
  id, text, source: "manual", source_label: null, active: true, resume_id: null, bullet_id: null, entry_id: null,
  experience_id: null, message_id: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
});

const req = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  h.jobs = {
    [JOB]: {
      id: JOB, title: "Data Intern", company: "Acme", location: "NYC", description: "Founded in 2010.", analysis: null,
      research: { url: "", page_text: "", notes: "", phrases: ["ship it weekly"], values: ["customer obsession"], extracted_at: null },
      cover_letter: null, updated_at: "t1",
    },
    [OTHER]: { id: OTHER, title: "Analyst", company: "Globex", location: "", description: "", cover_letter: null, updated_at: "t0" },
  };
  h.listError = null;
  h.tailoring = { posting_breakdown: breakdown, match_map: matchMap };
  h.tailoringError = null;
  h.facts = [fact("f1", "Wrote SQL reports for a logistics firm"), fact("f2", "Presented findings to two shift leads")];
  h.gemini = { text: LETTER, prompt: "" };
  h.reservation = "res1";
  h.updates = [];
});

describe("POST /api/cover-letter grounding", () => {
  it("sends the top matches and the company language to the model, fenced as data", async () => {
    const body = await (await coverLetter(req({ jobId: JOB }))).json();
    expect(body.cover_letter).toContain("Dear [Hiring Manager]");
    expect(h.gemini.prompt).toMatch(/<top_matches nonce="[^"]+">/);
    expect(h.gemini.prompt).toContain("Requirement: Comfortable writing SQL reports");
    expect(h.gemini.prompt).toContain("- Built a sales dashboard in Excel");
    expect(h.gemini.prompt).toContain("- Wrote SQL reports for a logistics firm");
    expect(h.gemini.prompt).toContain("Requirement: Explain findings to non-technical teams");
    expect(h.gemini.prompt).toContain("- Presented findings to two shift leads");
    expect(h.gemini.prompt).toMatch(/<company_language nonce="[^"]+">\nPhrases: ship it weekly\nValues: customer obsession/);
    expect(h.gemini.prompt).not.toContain("<other_letter");
  });

  it("leaves out the top matches when the match map is missing (migration 0017 not run)", async () => {
    h.tailoringError = { code: "42P01", message: 'relation "job_tailoring" does not exist' };
    const res = await coverLetter(req({ jobId: JOB }));
    expect(res.status).toBe(200);
    expect(h.gemini.prompt).not.toContain("<top_matches");
    expect(h.gemini.prompt).toContain("<company_language");
  });

  it("adds the other letter when distinctFrom is given, and the prompt says not to repeat it", async () => {
    h.jobs[OTHER].cover_letter = "Dear Globex,\n\nI admire your warehouse robots a great deal.";
    await coverLetter(req({ jobId: JOB, distinctFrom: OTHER }));
    expect(h.gemini.prompt).toMatch(/<other_letter nonce="[^"]+">\nDear Globex,\n\nI admire your warehouse robots a great deal\./);
    expect(h.gemini.prompt).toContain("shares no sentences or openings with it");
  });

  it("refuses to redraft against another letter it can't load, without an AI call", async () => {
    const res = await coverLetter(req({ jobId: JOB, distinctFrom: OTHER }));
    expect(res.status).toBe(409);
    expect(h.gemini.prompt).toBe("");
  });

  it("leaves out the top matches when the posting changed since the breakdown", async () => {
    h.jobs[JOB].description = "A different posting now.";
    await coverLetter(req({ jobId: JOB }));
    expect(h.gemini.prompt).not.toContain("<top_matches");
  });

  it("rejects a malformed distinctFrom", async () => {
    const res = await coverLetter(req({ jobId: JOB, distinctFrom: "not-a-uuid" }));
    expect(res.status).toBe(400);
    expect(h.gemini.prompt).toBe("");
  });

  it("answers with similar set when another job's letter is near-identical", async () => {
    h.jobs[OLD] = { id: OLD, title: "Analyst", company: "Globex", location: "", description: "", cover_letter: LETTER.replaceAll("Acme", "Globex"), updated_at: "t0" };
    const body = await (await coverLetter(req({ jobId: JOB }))).json();
    expect(body.similar).toEqual({ job_id: OLD, company: "Globex", title: "Analyst", score: expect.any(Number) });
    expect(body.similar.score).toBeGreaterThanOrEqual(0.8);
  });

  it("answers with similar null when no other letter is close", async () => {
    h.jobs[OLD] = {
      id: OLD, title: "Analyst", company: "Globex", location: "", description: "", cover_letter: "Dear Team,\n\nWe build fishing boats and want help with paperwork. ".repeat(4) + "\n\nSincerely,\nAnn", updated_at: "t0",
    };
    const body = await (await coverLetter(req({ jobId: JOB }))).json();
    expect(body.similar).toBeNull();
  });

  it("still returns the letter when loading the other letters fails", async () => {
    h.listError = { message: "boom" };
    const res = await coverLetter(req({ jobId: JOB }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.cover_letter).toContain("Dear [Hiring Manager]");
    expect(body.similar).toBeNull();
    expect(body.saved).toBe(true);
  });
});
