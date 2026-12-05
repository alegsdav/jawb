import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseTutorDeps, listThread } from "@/lib/tutor/runtimeStore";
import { MASTER_SCOPE, type TutorScope } from "@/lib/tutor/types";

const USER = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const JOB_SCOPE: TutorScope = { kind: "job", job_id: JOB };
const MASTER_FILTER = { method: "is", args: ["job_id", null] };
const JOB_FILTER = { method: "eq", args: ["job_id", JOB] };

type Call = { method: string; args: unknown[] };
type Query = { table: string; calls: Call[] };

function recordingSupabase(queries: Query[], rows: Record<string, unknown> = {}): SupabaseClient {
  const from = (table: string) => {
    const query: Query = { table, calls: [] };
    queries.push(query);
    const builder: unknown = new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === "then") {
            const result = { data: table in rows ? rows[table] : [], error: null, count: 0 };
            return (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => Promise.resolve(result).then(onOk, onErr);
          }
          return (...args: unknown[]) => {
            query.calls.push({ method: String(key), args });
            return builder;
          };
        },
      },
    );
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const messageQueries = (queries: Query[]) => queries.filter((q) => q.table === "tutor_messages");

describe("master tutor deps", () => {
  it("history and today's count read only the master thread", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER);
    await deps.loadContext();
    const [history, todayCount] = messageQueries(queries);
    expect(history.calls).toContainEqual(MASTER_FILTER);
    expect(history.calls).not.toContainEqual(JOB_FILTER);
    expect(todayCount.calls).toContainEqual(MASTER_FILTER);
    expect(todayCount.calls).toContainEqual({ method: "eq", args: ["role", "user"] });
  });

  it("findOpener reads only the master thread", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER);
    await deps.findOpener();
    const [opener] = messageQueries(queries);
    expect(opener.calls).toContainEqual(MASTER_FILTER);
    expect(opener.calls).toContainEqual({ method: "eq", args: ["role", "assistant"] });
  });

  it("saveMessage inserts with job_id null", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER);
    await deps.saveMessage({ role: "user", content: "hello", actions: [] });
    const [insert] = messageQueries(queries)[0].calls.filter((c) => c.method === "insert");
    expect(insert.args[0]).toMatchObject({ user_id: USER, job_id: null, role: "user", content: "hello" });
  });

  it("uses the master thread when no scope is passed", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER);
    await deps.findOpener();
    expect(messageQueries(queries)[0].calls).toContainEqual(MASTER_FILTER);
  });
});

describe("job tutor deps", () => {
  it("history and today's count read only that job's thread", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.loadContext();
    const [history, todayCount] = messageQueries(queries);
    expect(history.calls).toContainEqual(JOB_FILTER);
    expect(history.calls).not.toContainEqual(MASTER_FILTER);
    expect(todayCount.calls).toContainEqual(JOB_FILTER);
    expect(todayCount.calls).not.toContainEqual(MASTER_FILTER);
  });

  it("findOpener reads only that job's thread", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.findOpener();
    expect(messageQueries(queries)[0].calls).toContainEqual(JOB_FILTER);
  });

  it("saveMessage inserts with the job id", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.saveMessage({ role: "assistant", content: "hi", actions: [] });
    const [insert] = messageQueries(queries)[0].calls.filter((c) => c.method === "insert");
    expect(insert.args[0]).toMatchObject({ user_id: USER, job_id: JOB, role: "assistant" });
  });
});

describe("listThread", () => {
  it("defaults to the master thread", async () => {
    const queries: Query[] = [];
    await listThread(recordingSupabase(queries), { limit: 5 });
    expect(messageQueries(queries)[0].calls).toContainEqual(MASTER_FILTER);
    expect(messageQueries(queries)[0].calls).not.toContainEqual(JOB_FILTER);
  });

  it("reads one job's thread when given a job scope", async () => {
    const queries: Query[] = [];
    await listThread(recordingSupabase(queries), { limit: 5 }, JOB_SCOPE);
    expect(messageQueries(queries)[0].calls).toContainEqual(JOB_FILTER);
    expect(messageQueries(queries)[0].calls).not.toContainEqual(MASTER_FILTER);
  });

  it("keeps the before cursor alongside the scope", async () => {
    const queries: Query[] = [];
    await listThread(recordingSupabase(queries), { limit: 5, before: "2026-12-01T00:00:00.000+00:00" }, MASTER_SCOPE);
    const calls = messageQueries(queries)[0].calls;
    expect(calls).toContainEqual({ method: "lt", args: ["created_at", "2026-12-01T00:00:00.000+00:00"] });
    expect(calls).toContainEqual(MASTER_FILTER);
  });
});

describe("0018_job_tutor.sql", () => {
  const migration = readFileSync(join(process.cwd(), "supabase/migrations/0018_job_tutor.sql"), "utf8");

  it("adds job_id to tutor_messages, cascading from jobs", () => {
    expect(migration).toContain("add column if not exists job_id");
    expect(migration).toContain("on delete cascade");
  });

  it("replaces the chat policy so a job row must point at one of the student's own jobs", () => {
    expect(migration).toContain('drop policy if exists "own tutor messages"');
    expect(migration).toContain("job_id is null or exists");
  });
});
