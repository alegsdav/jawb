import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const ROW = {
  id: "f1", text: "Knows SQL", source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
};

/**
 * A `facts` table stand-in. Before migration 0012 (`withTutorColumns` false), any select that names experience_id
 * fails with Postgres' missing-column error (42703). Records every select's column list.
 */
function factsSupabase(withTutorColumns: boolean) {
  const selects: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const supabase = {
    from: () => {
      let cols = "";
      let pending: Record<string, unknown>[] | null = null;
      const q = {
        select(c: string) {
          cols = c;
          selects.push(c);
          return q;
        },
        order: () => q,
        insert(rows: Record<string, unknown>[]) {
          pending = rows;
          inserted.push(...rows);
          return q;
        },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
          if (pending) {
            const data = pending.map((r, i) => ({ id: `new${i}`, created_at: "", updated_at: "", ...r }));
            return Promise.resolve({ data, error: null }).then(res, rej);
          }
          if (!withTutorColumns && cols.includes("experience_id")) {
            const error = { code: "42703", message: "column facts.experience_id does not exist" };
            return Promise.resolve({ data: null, error }).then(res, rej);
          }
          return Promise.resolve({ data: [ROW], error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
  return { supabase: supabase as unknown as SupabaseClient, selects, inserted };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("factStore before migration 0012", () => {
  it("reads with the 0012 columns when they exist", async () => {
    vi.resetModules();
    const { loadFacts, FACT_COLS } = await import("@/lib/factStore");
    const { supabase, selects } = factsSupabase(true);
    const r = await loadFacts(supabase);
    expect(selects).toEqual([FACT_COLS]);
    expect(FACT_COLS).toContain("experience_id");
    expect(r.facts).toEqual([ROW]);
  });

  it("retries once with the base columns when the 0012 columns are missing, and reads them as null", async () => {
    vi.resetModules();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { loadFacts, FACT_COLS_BASE } = await import("@/lib/factStore");
    const { supabase, selects } = factsSupabase(false);

    const first = await loadFacts(supabase);
    expect(first).toEqual({
      facts: [{ ...ROW, experience_id: null, message_id: null }],
      missing: false,
      error: null,
    });
    expect(selects).toHaveLength(2);
    expect(selects[1]).toBe(FACT_COLS_BASE);
    expect(warn).toHaveBeenCalledTimes(1);

    // Logged once per process, not on every read.
    await loadFacts(supabase);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("insertFacts works without the 0012 columns (it selects the base columns)", async () => {
    vi.resetModules();
    const { insertFacts } = await import("@/lib/factStore");
    const { supabase, inserted } = factsSupabase(false);
    const r = await insertFacts(supabase, [{ text: "Knows Go", source: "manual" }], []);
    expect(r.ok).toBe(true);
    expect(inserted).toHaveLength(1);
    if (r.ok) expect(r.value[0]).toMatchObject({ text: "Knows Go", experience_id: null, message_id: null });
  });
});
