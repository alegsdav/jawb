import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readJobRow } from "@/lib/tutor/runtimeStore";

type Result = { data: unknown; error: { code?: string; message: string } | null };

const BASE = "id, title, company, location, status";
const WITH_DEADLINE = "id, title, company, location, status, deadline";
const WITH_RESEARCH = "id, title, company, location, status, deadline, research";
const FULL = "id, title, company, location, status, deadline, name, research";

const row = { id: "job-1", title: "Engineer", company: "Acme", location: null, status: "to_apply" };
const missing = (column: string) => ({ code: "42703", message: `column jobs.${column} does not exist` });

function fakeSupabase(results: Result[]) {
  const selects: string[] = [];
  const client = {
    from: () => ({
      select: (cols: string) => {
        selects.push(cols);
        const result = results[selects.length - 1] ?? { data: null, error: null };
        return { eq: () => ({ maybeSingle: async () => result }) };
      },
    }),
  };
  return { client: client as unknown as SupabaseClient, selects };
}

describe("readJobRow", () => {
  it("returns the first select's data when no column is missing", async () => {
    const { client, selects } = fakeSupabase([{ data: row, error: null }]);
    const result = await readJobRow(client, "job-1");
    expect(selects).toEqual([FULL]);
    expect(result).toEqual({ data: row, error: null });
  });

  it("falls through to the select without name when name is missing, keeping deadline", async () => {
    const { client, selects } = fakeSupabase([
      { data: null, error: missing("name") },
      { data: row, error: null },
    ]);
    const result = await readJobRow(client, "job-1");
    expect(selects).toEqual([FULL, WITH_RESEARCH]);
    expect(selects[1]).toContain("deadline");
    expect(result).toEqual({ data: row, error: null });
  });

  it("falls through to the select with deadline when name and research are missing", async () => {
    const { client, selects } = fakeSupabase([
      { data: null, error: missing("name") },
      { data: null, error: missing("research") },
      { data: row, error: null },
    ]);
    const result = await readJobRow(client, "job-1");
    expect(selects).toEqual([FULL, WITH_RESEARCH, WITH_DEADLINE]);
    expect(result).toEqual({ data: row, error: null });
  });

  it("falls through to the base select when every optional column is missing", async () => {
    const { client, selects } = fakeSupabase([
      { data: null, error: missing("name") },
      { data: null, error: missing("research") },
      { data: null, error: missing("deadline") },
      { data: row, error: null },
    ]);
    const result = await readJobRow(client, "job-1");
    expect(selects).toEqual([FULL, WITH_RESEARCH, WITH_DEADLINE, BASE]);
    expect(result).toEqual({ data: row, error: null });
  });

  it("returns a non-missing-column error as is, without trying further selects", async () => {
    const error = { code: "42501", message: "permission denied for table jobs" };
    const { client, selects } = fakeSupabase([{ data: null, error }]);
    const result = await readJobRow(client, "job-1");
    expect(selects).toEqual([FULL]);
    expect(result).toEqual({ data: null, error });
  });
});
