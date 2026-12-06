import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseTutorDeps, jobOpenerMessageId, listThread } from "@/lib/tutor/runtimeStore";
import { MessageIdTakenError } from "@/lib/tutor/runtime";
import { MASTER_SCOPE, type TutorScope } from "@/lib/tutor/types";

const USER = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const JOB_SCOPE: TutorScope = { kind: "job", job_id: JOB };
const MASTER_FILTER = { method: "is", args: ["job_id", null] };
const JOB_FILTER = { method: "eq", args: ["job_id", JOB] };

type Call = { method: string; args: unknown[] };
type Query = { table: string; calls: Call[] };

type PgError = { code: string; message: string };

function recordingSupabase(queries: Query[], rows: Record<string, unknown> = {}, insertError: PgError | null = null): SupabaseClient {
  const from = (table: string) => {
    const query: Query = { table, calls: [] };
    queries.push(query);
    const builder: unknown = new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === "then") {
            const failed = insertError !== null && query.calls.some((c) => c.method === "insert");
            const result = { data: table in rows ? rows[table] : [], error: failed ? insertError : null, count: 0 };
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

  it("hasAnyMessage reads only the master thread, from either role", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER);
    await deps.hasAnyMessage();
    const [any] = messageQueries(queries);
    expect(any.calls).toContainEqual(MASTER_FILTER);
    expect(any.calls).not.toContainEqual({ method: "eq", args: ["role", "assistant"] });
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
    await deps.hasAnyMessage();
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

  it("hasAnyMessage reads only that job's thread", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.hasAnyMessage();
    expect(messageQueries(queries)[0].calls).toContainEqual(JOB_FILTER);
    expect(messageQueries(queries)[0].calls).not.toContainEqual({ method: "eq", args: ["role", "assistant"] });
  });

  it("saveMessage inserts with the job id", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.saveMessage({ role: "assistant", content: "hi", actions: [] });
    const [insert] = messageQueries(queries)[0].calls.filter((c) => c.method === "insert");
    expect(insert.args[0]).toMatchObject({ user_id: USER, job_id: JOB, role: "assistant" });
    expect(insert.args[0]).not.toHaveProperty("id");
  });

  it("saves the opener under an id made from the user and the job, so each job has one", async () => {
    const queries: Query[] = [];
    const deps = createSupabaseTutorDeps(recordingSupabase(queries), USER, JOB_SCOPE);
    await deps.saveMessage({ opener: true, role: "assistant", content: "hi", actions: [] });
    const [insert] = messageQueries(queries)[0].calls.filter((c) => c.method === "insert");
    expect(insert.args[0]).toMatchObject({ id: jobOpenerMessageId(USER, JOB), user_id: USER, job_id: JOB, role: "assistant" });
    expect(insert.args[0]).not.toHaveProperty("opener");
  });

  it("makes a stable, valid uuid that differs by user and by job, and isn't the job's own id", () => {
    const id = jobOpenerMessageId(USER, JOB);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(jobOpenerMessageId(USER, JOB)).toBe(id);
    expect(id).not.toBe(JOB);
    expect(jobOpenerMessageId("00000000-0000-4000-8000-000000000999", JOB)).not.toBe(id);
  });

  it("a unique violation on that insert is MessageIdTakenError: the job already has its opener", async () => {
    const duplicate = { code: "23505", message: 'duplicate key value violates unique constraint "tutor_messages_pkey"' };
    const deps = createSupabaseTutorDeps(recordingSupabase([], {}, duplicate), USER, JOB_SCOPE);
    await expect(deps.saveMessage({ opener: true, role: "assistant", content: "hi", actions: [] })).rejects.toBeInstanceOf(MessageIdTakenError);
  });

  it("a unique violation on an ordinary message is not a taken opener", async () => {
    const duplicate = { code: "23505", message: "duplicate key" };
    const deps = createSupabaseTutorDeps(recordingSupabase([], {}, duplicate), USER, JOB_SCOPE);
    const error = await deps.saveMessage({ role: "user", content: "hi", actions: [] }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(MessageIdTakenError);
  });

  it("any other insert error is reported as before, not as a taken id", async () => {
    const denied = { code: "42501", message: "permission denied for table tutor_messages" };
    const deps = createSupabaseTutorDeps(recordingSupabase([], {}, denied), USER, JOB_SCOPE);
    const error = await deps.saveMessage({ opener: true, role: "assistant", content: "hi", actions: [] }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(MessageIdTakenError);
    expect((error as Error).message).toBe("Couldn't save the message: permission denied for table tutor_messages");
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
