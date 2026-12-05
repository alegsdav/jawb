import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maybePostCheckin } from "@/lib/tutor/checkinServer";
import { CHECKIN_LEAD_IN } from "@/lib/tutor/checkin";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-05T12:00:00.000Z");
const USER = "11111111-1111-4111-8111-111111111111";
const MARKER = "nudge_state->>checkin_last_at";

type Store = {
  tables: Record<string, Record<string, unknown> | null>;
  writes: { table: string; op: "insert" | "update"; row: Record<string, unknown> }[];
  reads: string[];
  readFilters: { table: string; filters: Filter[] }[];
  failing?: string;
  failInsert?: string;
};

type Filter = { column: string; op: "eq" | "is"; value: unknown };

const markerOf = (row: Record<string, unknown> | null): unknown =>
  (row?.nudge_state as { checkin_last_at?: unknown } | undefined)?.checkin_last_at ?? null;

function fakeSupabase(store: Store): SupabaseClient {
  const from = (table: string) => {
    const filters: Filter[] = [];
    let pending: Record<string, unknown> | null = null;

    const applyUpdate = (values: Record<string, unknown>) => {
      const row = store.tables[table] ?? {};
      const matches = filters.every((f) => {
        if (f.column !== MARKER) return true;
        const current = markerOf(row);
        return f.op === "is" ? current === null : current === f.value;
      });
      if (!matches) return Promise.resolve({ data: [], error: null });
      store.tables[table] = { ...row, ...values };
      store.writes.push({ table, op: "update", row: values });
      return Promise.resolve({ data: [{ user_id: USER }], error: null });
    };

    const builder = {
      select: () => (pending === null ? builder : applyUpdate(pending)),
      eq: (column: string, value: unknown) => {
        filters.push({ column, op: "eq", value });
        return builder;
      },
      is: (column: string, value: unknown) => {
        filters.push({ column, op: "is", value });
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      update: (values: Record<string, unknown>) => {
        pending = values;
        return builder;
      },
      maybeSingle: () => {
        store.reads.push(table);
        store.readFilters.push({ table, filters: [...filters] });
        if (store.failing === table) return Promise.resolve({ data: null, error: { message: `${table} is down` } });
        return Promise.resolve({ data: store.tables[table] ?? null, error: null });
      },
      insert: (row: Record<string, unknown>) => {
        if (store.failInsert === table) return Promise.resolve({ error: { message: `${table} refused the insert` } });
        store.writes.push({ table, op: "insert", row });
        return Promise.resolve({ error: null });
      },
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const profile = (over: Record<string, unknown> = {}) => ({
  settings: {},
  nudge_state: {},
  onboarded_at: "2026-10-01T00:00:00.000Z",
  ...over,
});

const changedAt = (daysBefore: number, from: Date = now) => new Date(from.getTime() - daysBefore * DAY).toISOString();

const questionAction = (question: string) => ({
  id: "checkin:old",
  action: { type: "ask_question", question, chips: ["Yes, something new"] },
});

let store: Store;
beforeEach(() => {
  store = {
    tables: {
      tutor_profile: profile(),
      resumes: { updated_at: changedAt(120) },
      experiences: null,
      facts: null,
      experience_bullets: null,
      tutor_messages: null,
    },
    writes: [],
    reads: [],
    readFilters: [],
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("maybePostCheckin", () => {
  it("posts once when due, and records checkin_last_at in nudge_state without touching settings", async () => {
    const settings = { brutal: true, nudges: "low" };
    const nudgeState = { last_nudge_at: "2026-11-30T00:00:00.000Z", checked: { b1: "hash" } };
    store.tables.tutor_profile = profile({ settings, nudge_state: nudgeState });
    await maybePostCheckin(fakeSupabase(store), USER, now);

    const markerWrite = store.writes.find((w) => w.table === "tutor_profile");
    expect(markerWrite?.op).toBe("update");
    expect(markerWrite?.row).toEqual({ nudge_state: { ...nudgeState, checkin_last_at: now.toISOString() } });
    expect(store.tables.tutor_profile?.settings).toEqual(settings);

    const messageWrite = store.writes.find((w) => w.table === "tutor_messages");
    expect(messageWrite?.row.role).toBe("assistant");
    expect(messageWrite?.row.content).toBe(CHECKIN_LEAD_IN);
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
    expect(posted).toBe(2);
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes.length).toBe(posted);
  });

  it("returns before the change queries when a check-in was shown within the interval", async () => {
    store.tables.tutor_profile = profile({ nudge_state: { checkin_last_at: changedAt(10) } });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.reads).toEqual(["tutor_profile"]);
    expect(store.writes).toEqual([]);
  });

  it("returns before the change queries when checkins are off or nudges are off", async () => {
    store.tables.tutor_profile = profile({ settings: { checkin: "off" } });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    store.tables.tutor_profile = profile({ settings: { nudges: "off" } });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.reads).toEqual(["tutor_profile", "tutor_profile"]);
    expect(store.writes).toEqual([]);
  });

  it("posts nothing while a snooze is running", async () => {
    store.tables.tutor_profile = profile({ settings: { checkin_snoozed_until: new Date(now.getTime() + DAY).toISOString() } });
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.reads).toEqual(["tutor_profile"]);
    expect(store.writes).toEqual([]);
  });

  it("posts after a 30-day snooze ends, even though the last check-in was shown within the interval", async () => {
    const later = new Date("2027-01-10T12:00:00.000Z");
    store.tables.tutor_profile = profile({
      settings: { checkin_snoozed_until: "2027-01-04T12:00:00.000Z" },
      nudge_state: { checkin_last_at: "2026-12-05T12:00:00.000Z" },
    });
    store.tables.resumes = { updated_at: changedAt(120, later) };
    await maybePostCheckin(fakeSupabase(store), USER, later);
    expect(store.writes.find((w) => w.table === "tutor_messages")).toBeDefined();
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

  it("lets only one of two concurrent loads post the check-in", async () => {
    await Promise.all([maybePostCheckin(fakeSupabase(store), USER, now), maybePostCheckin(fakeSupabase(store), USER, now)]);
    expect(store.writes.filter((w) => w.table === "tutor_messages")).toHaveLength(1);
    expect(store.writes.filter((w) => w.table === "tutor_profile")).toHaveLength(1);
  });

  it("restores the previous checkin_last_at when the message insert fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const previous = changedAt(200);
    store.tables.tutor_profile = profile({ nudge_state: { checked: {}, checkin_last_at: previous } });
    store.failInsert = "tutor_messages";
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.tables.tutor_profile?.nudge_state).toEqual({ checked: {}, checkin_last_at: previous });
    expect(warn).toHaveBeenCalled();
  });

  it("removes checkin_last_at again when the insert fails and none was recorded before", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    store.failInsert = "tutor_messages";
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.tables.tutor_profile?.nudge_state).toEqual({});
  });

  it("posts nothing while the newest message is an unanswered question", async () => {
    store.tables.tutor_messages = {
      role: "assistant",
      actions: [{ id: "q1", action: { type: "ask_question", question: "Which role?", chips: [] } }],
    };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes).toEqual([]);
  });

  it("posts nothing while the newest message offers link candidates for a fact", async () => {
    store.tables.tutor_messages = {
      role: "assistant",
      actions: [
        {
          id: "s1",
          action: { type: "save_fact" },
          applied: { link_candidates: [{ experience_id: "e1", title: "Acme internship" }] },
        },
      ],
    };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes).toEqual([]);
  });

  it("ignores a rejected save when looking for an open question", async () => {
    store.tables.tutor_messages = {
      role: "assistant",
      actions: [{ id: "r1", rejected: { name: "save_fact", reason: "Not saved." } }],
    };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes.filter((w) => w.table === "tutor_messages")).toHaveLength(1);
  });

  it("posts a new check-in after an earlier check-in was snoozed, even though it is still the newest message", async () => {
    const later = new Date("2027-01-10T12:00:00.000Z");
    store.tables.tutor_profile = profile({
      settings: { checkin_snoozed_until: "2027-01-04T12:00:00.000Z" },
      nudge_state: { checkin_last_at: "2026-12-05T12:00:00.000Z" },
    });
    store.tables.resumes = { updated_at: changedAt(120, later) };
    store.tables.tutor_messages = {
      role: "assistant",
      actions: [
        {
          id: "checkin:earlier",
          action: { type: "ask_question", question: "Anything new since August? A project, a role, a result?", chips: ["Remind me next month"] },
        },
      ],
    };
    await maybePostCheckin(fakeSupabase(store), USER, later);
    expect(store.writes.filter((w) => w.table === "tutor_messages")).toHaveLength(1);
  });

  it("reads the latest message from the master thread only, and inserts without a job id", async () => {
    await maybePostCheckin(fakeSupabase(store), USER, now);
    const messageRead = store.readFilters.find((r) => r.table === "tutor_messages");
    expect(messageRead?.filters).toContainEqual({ column: "job_id", op: "is", value: null });
    const messageWrite = store.writes.find((w) => w.table === "tutor_messages");
    expect(messageWrite?.row).not.toHaveProperty("job_id");
  });

  it("posts when the newest message is the student's, even after an old question", async () => {
    store.tables.tutor_messages = { role: "user", actions: [questionAction("Which role?")] };
    await maybePostCheckin(fakeSupabase(store), USER, now);
    expect(store.writes.filter((w) => w.table === "tutor_messages")).toHaveLength(1);
  });

  it("swallows a failure, logs it, and does not throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.failing = "resumes";
    await expect(maybePostCheckin(fakeSupabase(store), USER, now)).resolves.toBeUndefined();
    expect(store.writes).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});
