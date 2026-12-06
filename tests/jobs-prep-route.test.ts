import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Resume } from "@/lib/types";

const h = vi.hoisted(() => ({
  finishes: [] as string[],
  user: { id: "u1", email: "a@b.c" } as { id: string; email: string } | null,
  job: null as Record<string, unknown> | null,
  copy: null as Resume | null,
  facts: [] as Record<string, unknown>[],
  experiences: [] as Record<string, unknown>[],
  bullets: [] as Record<string, unknown>[],
  tailoring: null as Record<string, unknown> | null,
  missing: false,
  reservation: "res" as string | null,
  prompts: [] as string[],
  breakdownReply: null as unknown,
  matchReply: null as unknown,
  refused: [] as string[],
  embedCalls: [] as string[][],
}));

const VECTOR = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));

function fakeSupabase() {
  return {
    rpc: async (name: string) => ({ data: name === "reserve_ai_call" ? h.reservation : null, error: null }),
    from(table: string) {
      let upsert: Record<string, unknown> | null = null;
      let single = false;
      const rows = (): unknown[] => {
        if (table === "jobs") return h.job ? [h.job] : [];
        if (table === "resumes") return h.copy ? [{ content: h.copy }] : [];
        if (table === "facts") return h.facts;
        if (table === "experiences") return h.experiences;
        if (table === "experience_bullets") return h.bullets;
        if (table === "job_tailoring") return h.tailoring ? [h.tailoring] : [];
        return [];
      };
      const q = {
        select: () => q,
        eq: () => q,
        not: () => q,
        order: () => q,
        maybeSingle: () => ((single = true), q),
        upsert: (values: Record<string, unknown>) => ((upsert = values), q),
        then: (resolve: (v: unknown) => unknown) => {
          if (table === "job_tailoring" && h.missing) {
            return Promise.resolve({
              data: null,
              error: { code: "42P01", message: 'relation "public.job_tailoring" does not exist' },
            }).then(resolve);
          }
          if (upsert) {
            h.tailoring = { ...(h.tailoring ?? {}), ...upsert };
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          const data = single ? (rows()[0] ?? null) : rows();
          return Promise.resolve({ data, error: null }).then(resolve);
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
  geminiJSON: async (prompt: string) => {
    h.prompts.push(prompt);
    return prompt.includes("You break a job posting") ? h.breakdownReply : h.matchReply;
  },
}));
vi.mock("@/lib/tutor/embed", () => ({
  embedTexts: async (texts: string[]) => {
    h.embedCalls.push(texts);
    return texts.map(() => VECTOR);
  },
}));
vi.mock("@/lib/aiBudget", async (orig) => {
  const actual = await orig<typeof import("@/lib/aiBudget")>();
  return {
    ...actual,
    withAiBudget: async (_supabase: unknown, opts: { action: string }, fn: (meter: { add: () => void }) => unknown) => {
      if (h.refused.includes(opts.action)) {
        throw new actual.AiBudgetError("You've reached your limit of 120 quick AI actions per hour.", 429, "light", null);
      }
      try {
        const out = await fn({ add() {} });
        h.finishes.push(`${opts.action}:ok`);
        return out;
      } catch (e) {
        h.finishes.push(`${opts.action}:failed`);
        throw e;
      }
    },
  };
});

import { POST } from "@/app/api/jobs/[id]/prep/route";

const JOB_ID = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c11";

const req = () => new Request(`http://x/api/jobs/${JOB_ID}/prep`, { method: "POST" });
const call = (id: string) => POST(req(), { params: Promise.resolve({ id }) });

const copy: Resume = {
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

beforeEach(() => {
  h.finishes = [];
  h.user = { id: "u1", email: "a@b.c" };
  h.job = { description: "Insight is hiring an Account Executive I. You will build and manage your own book of business." };
  h.copy = copy;
  h.facts = [
    {
      id: "f1",
      text: "Cold called 40 local businesses",
      source: "resume",
      source_label: null,
      active: true,
      resume_id: null,
      bullet_id: null,
      entry_id: null,
      experience_id: null,
      message_id: null,
      created_at: "",
      updated_at: "",
      embedding: VECTOR,
    },
  ];
  h.experiences = [];
  h.bullets = [];
  h.tailoring = null;
  h.missing = false;
  h.reservation = "res";
  h.refused = [];
  h.embedCalls = [];
  h.prompts = [];
  h.breakdownReply = {
    overview: "An account executive role.",
    requirements: [
      { kind: "responsibility", text: "Build and manage your own book of business", weight: "must", order: 0, repeated: false },
    ],
    screening_terms: [],
  };
  h.matchReply = {
    requirements: [
      {
        requirement_id: "r1",
        status: "matched",
        evidence: [{ kind: "bullet", bullet_id: "b1" }],
        reason: "Matches 'book of business': you built a tool for students.",
      },
    ],
    bullets: [{ bullet_id: "b1", requirement_ids: ["r1"], reason: "Shows building." }],
  };
});

describe("POST /api/jobs/[id]/prep", () => {
  it("answers 401 when signed out", async () => {
    h.user = null;
    const res = await call(JOB_ID);
    expect(res.status).toBe(401);
    expect(h.prompts).toEqual([]);
  });

  it("answers 400 for an id that is not a uuid", async () => {
    const res = await call("not-a-uuid");
    expect(res.status).toBe(400);
    expect(h.prompts).toEqual([]);
  });

  it("answers 404 when the job does not exist", async () => {
    h.job = null;
    const res = await call(JOB_ID);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("This job no longer exists. It may have been deleted.");
  });

  it("answers 503 with the migration hint when job_tailoring is missing, and makes no AI call", async () => {
    h.missing = true;
    const res = await call(JOB_ID);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Run supabase/migrations/0017_job_tailoring.sql first.");
    expect(h.prompts).toEqual([]);
  });

  it("builds the breakdown and the map, saves both, and returns them", async () => {
    const res = await call(JOB_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.built).toEqual({ breakdown: true, match: true });
    expect(body.breakdown.requirements.map((r: { id: string }) => r.id)).toEqual(["r1"]);
    expect(body.match_map.requirements[0]).toMatchObject({ requirement_id: "r1", status: "matched" });
    expect(body.match_map.bullets[0]).toMatchObject({ bullet_id: "b1", fit: "green" });
    expect(h.tailoring).toMatchObject({ job_id: JOB_ID, posting_breakdown: expect.any(Object), match_map: expect.any(Object) });
    expect(h.prompts).toHaveLength(2);
    expect(h.embedCalls).toHaveLength(1);
  });

  it("counts a match run whose replies never normalize, because the model answered", async () => {
    h.matchReply = { nonsense: true };
    const res = await call(JOB_ID);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(h.finishes).toContain("match_map:ok");
    expect(h.finishes).not.toContain("match_map:failed");
  });

  it("with the match budget used up, answers 429 and never calls the embedding model", async () => {
    h.refused = ["match_map"];
    const res = await call(JOB_ID);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toContain("limit");
    expect(h.embedCalls).toEqual([]);
    expect(h.prompts).toHaveLength(1);
    expect(h.tailoring?.match_map).toBeUndefined();
  });

  it("returns stored state without any AI call on the next run", async () => {
    await call(JOB_ID);
    h.prompts = [];
    const res = await call(JOB_ID);
    expect(res.status).toBe(200);
    expect((await res.json()).built).toEqual({ breakdown: false, match: false });
    expect(h.prompts).toEqual([]);
  });
});
