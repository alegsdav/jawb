import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maybePostCheckin } from "@/lib/tutor/checkinServer";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-05T12:00:00.000Z");
const USER = "11111111-1111-4111-8111-111111111111";

type Store = {
  tables: Record<string, Record<string, unknown> | null>;
  writes: { table: string; op: "insert" | "upsert"; row: Record<string, unknown> }[];
  failing?: string;
};

function fakeSupabase(store: Store): SupabaseClient {
  const from = (table: string) => {
    const read = () =>
      store.failing === table
        ? Promise.resolve({ data: null, error: { message: `${table} is down` } })
        : Promise.resolve({ data: store.tables[table] ?? null, error: null });
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: read,
      insert: (row: Record<string, unknown>) => {
        store.writes.push({ table, op: "insert", row });
        return Promise.resolve({ error: null });
      },
      upsert: (row: Record<string, unknown>) => {
        store.writes.push({ table, op: "upsert", row });
        return Promise.resolve({ error: null });
      },
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const profile = (over: Record<string, unknown> = {}) => ({
  settings: {},
  onboarded_at: "2026-10-01T00:00:00.000Z",
  ...over,
});

const changedAt = (daysBefore: number) => new Date(now.getTime() - daysBefore * DAY).toISOString();

let store: Store;
beforeEach(() => {
  store = {
    tables: {
      tutor_profile: profile(),
      resumes: { updated_at: changedAt(120) },
      experiences: null,
      facts: null,
      experience_bullets: null,
    },
    writes: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("maybePostCheckin", () => {
  it("posts once when due, and records checkin_last_at with the other settings kept", async () => {
    store.tables.tutor_profile = profile({ settings: { brutal: true, nudges: "low" } });
    await maybePostCheckin(fakeSupabase(store), USER, now);

    const settingsWrite = store.writes.find((w) => w.table === "tutor_profile");
    expect(settingsWrite?.op).toBe("upsert");
    expect(settingsWrite?.row.settings).toEqual({ brutal: true, nudges: "low", checkin_last_at: now.toISOString() });

    const messageWrite = store.writes.find((w) => w.table === "tutor_messages");
    expect(messageWrite?.row.role).toBe("assistant");
    expect(messageWrite?.row.content).toBe("Anything new since August? A project, a role, a result?");
    const [action] = messageWrite?.row.actions as { id: string; action: { type: string; chips: string[] } }[];
    expect(action.id.startsWith("checkin:")).toBe(true);
    expect(action.action).toEqual({
      type: "ask_question",
      question: "Anything new since August? A project, a role, a result?",
      chips: ["Yes, something new", "Remind me next month", "Stop these check-ins"],
    });
  });

  it("does not post a second time once checkin_last_at is recorded", async () => {
    await maybePostCheckin(fakeSupabase(store), USER, now);
    const posted = store.writes.length;
    store.tables.tutor_profile = profile({ settings: { checkin_last_at: now.toISOString() } });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes.length).toBe(posted);
  });

  it("posts nothing before onboarding", async () => {
    store.tables.tutor_profile = profile({ onboarded_at: null });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes).toEqual([]);
  });

  it("posts nothing when the resume changed recently", async () => {
    store.tables.resumes = { updated_at: changedAt(10) };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes).toEqual([]);
  });

  it("uses the latest change across the tables", async () => {
    store.tables.facts = { updated_at: changedAt(5) };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes).toEqual([]);
  });

  it("swallows a failure, logs it, and does not throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.failing = "resumes";
    await expect(maybePostCheckin(fakeSupabase(store), USER, now)).resolves.toBeUndefined();
    expect(store.writes).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});
