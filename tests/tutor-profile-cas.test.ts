import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseTutorDeps, retryOnLostRace } from "@/lib/tutor/runtimeStore";

const USER = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;
type Db = { row: Row | null; races: number; reads: number; updates: Row[]; upserts: Row[]; clock: number };

function fakeProfileDb(row: Row | null, races = 0): { db: Db; supabase: SupabaseClient } {
  const db: Db = { row, races, reads: 0, updates: [], upserts: [], clock: 0 };
  const bump = () => `t${++db.clock}`;
  const from = (table: string) => {
    if (table !== "tutor_profile") throw new Error(`unexpected table ${table}`);
    return {
      select: () => ({
        maybeSingle: async () => {
          db.reads += 1;
          return { data: db.row, error: null };
        },
      }),
      update: (patch: Row) => {
        const filters: Row = {};
        const chain = {
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return chain;
          },
          select: async () => {
            if (db.races > 0) {
              db.races -= 1;
              db.row = { ...(db.row ?? {}), updated_at: bump() };
            }
            const matches = db.row !== null && (filters.updated_at === undefined || filters.updated_at === db.row.updated_at);
            if (!matches) return { data: [], error: null };
            db.row = { ...(db.row ?? {}), ...patch, updated_at: bump() };
            db.updates.push(patch);
            return { data: [{ user_id: USER }], error: null };
          },
        };
        return chain;
      },
      upsert: async (row: Row) => {
        db.upserts.push(row);
        return { error: null };
      },
    };
  };
  return { db, supabase: { from } as unknown as SupabaseClient };
}

const profile = (over: Row = {}): Row => ({
  skills: ["SQL"],
  settings: { brutal: true, nudges: "low" },
  updated_at: "t0",
  ...over,
});

describe("retryOnLostRace", () => {
  it("stops at the first attempt that saves", async () => {
    let calls = 0;
    expect(await retryOnLostRace(async () => ++calls === 1)).toBe(true);
    expect(calls).toBe(1);
  });

  it("retries after a lost race and succeeds on a later attempt", async () => {
    let calls = 0;
    expect(await retryOnLostRace(async () => ++calls === 2)).toBe(true);
    expect(calls).toBe(2);
  });

  it("gives up after three attempts", async () => {
    let calls = 0;
    expect(await retryOnLostRace(async () => (calls += 1) < 0)).toBe(false);
    expect(calls).toBe(3);
  });
});

describe("addSkill", () => {
  it("saves a new skill on the first try", async () => {
    const { db, supabase } = fakeProfileDb(profile());
    const deps = createSupabaseTutorDeps(supabase, USER);
    expect(await deps.addSkill("Figma")).toEqual({ added: true, full: false });
    expect(db.updates).toEqual([{ skills: ["SQL", "Figma"] }]);
    expect(db.reads).toBe(1);
  });

  it("re-reads and saves again after a lost race", async () => {
    const { db, supabase } = fakeProfileDb(profile(), 1);
    const deps = createSupabaseTutorDeps(supabase, USER);
    expect(await deps.addSkill("Figma")).toEqual({ added: true, full: false });
    expect(db.updates).toEqual([{ skills: ["SQL", "Figma"] }]);
    expect(db.reads).toBe(2);
  });

  it("reports that the save failed after three lost races", async () => {
    const { db, supabase } = fakeProfileDb(profile(), 3);
    const deps = createSupabaseTutorDeps(supabase, USER);
    await expect(deps.addSkill("Figma")).rejects.toThrow("save your skills");
    expect(db.updates).toEqual([]);
    expect(db.reads).toBe(3);
  });

  it("writes nothing for a skill already on the list", async () => {
    const { db, supabase } = fakeProfileDb(profile());
    const deps = createSupabaseTutorDeps(supabase, USER);
    expect(await deps.addSkill("sql")).toEqual({ added: false, full: false });
    expect(db.updates).toEqual([]);
  });

  it("falls back to an upsert when there is no profile row yet", async () => {
    const { db, supabase } = fakeProfileDb(null);
    const deps = createSupabaseTutorDeps(supabase, USER);
    expect(await deps.addSkill("Figma")).toEqual({ added: true, full: false });
    expect(db.upserts).toEqual([{ user_id: USER, skills: ["Figma"] }]);
  });
});

describe("setSettings", () => {
  it("merges the new keys into the stored settings", async () => {
    const { db, supabase } = fakeProfileDb(profile());
    const deps = createSupabaseTutorDeps(supabase, USER);
    await deps.setSettings({ build_mode: false });
    expect(db.updates).toEqual([{ settings: { brutal: true, nudges: "low", build_mode: false } }]);
  });

  it("re-reads and merges again after a lost race", async () => {
    const { db, supabase } = fakeProfileDb(profile(), 2);
    const deps = createSupabaseTutorDeps(supabase, USER);
    await deps.setSettings({ brutal: true });
    expect(db.updates).toEqual([{ settings: { brutal: true, nudges: "low" } }]);
    expect(db.reads).toBe(3);
  });

  it("reports that the save failed after three lost races", async () => {
    const { db, supabase } = fakeProfileDb(profile(), 3);
    const deps = createSupabaseTutorDeps(supabase, USER);
    await expect(deps.setSettings({ brutal: false })).rejects.toThrow("save your settings");
    expect(db.updates).toEqual([]);
  });
});
