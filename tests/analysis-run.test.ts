import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANALYZING_MAX_MS, analyzingSince, markAnalyzing } from "@/lib/analysisRun";

type RpcResult = { data: unknown; error: unknown };

function fakeClient(result: RpcResult | (() => Promise<RpcResult>)) {
  const rpc = vi.fn(() => (typeof result === "function" ? result() : Promise.resolve(result)));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

describe("analyzingSince", () => {
  it("returns the local start time from the database age", async () => {
    const { client, rpc } = fakeClient({ data: 5000, error: null });
    expect(await analyzingSince(client, "job-1", 100000)).toBe(95000);
    expect(rpc).toHaveBeenCalledWith("analysis_run_age_ms", { p_job: "job-1" });
  });

  it("returns null when there is no run (null data)", async () => {
    const { client } = fakeClient({ data: null, error: null });
    expect(await analyzingSince(client, "job-1", 100000)).toBeNull();
  });

  it("returns null on an rpc error, including a missing function", async () => {
    const { client } = fakeClient({ data: null, error: { message: "function analysis_run_age_ms does not exist", code: "42883" } });
    expect(await analyzingSince(client, "job-1", 100000)).toBeNull();
  });

  it("returns null when the age is at or past the maximum", async () => {
    const { client } = fakeClient({ data: ANALYZING_MAX_MS, error: null });
    expect(await analyzingSince(client, "job-1", 100000)).toBeNull();
    const older = fakeClient({ data: ANALYZING_MAX_MS + 1, error: null });
    expect(await analyzingSince(older.client, "job-1", 100000)).toBeNull();
  });

  it("returns null for a negative age", async () => {
    const { client } = fakeClient({ data: -1, error: null });
    expect(await analyzingSince(client, "job-1", 100000)).toBeNull();
  });
});

describe("markAnalyzing", () => {
  it("marks the job as running", async () => {
    const { client, rpc } = fakeClient({ data: null, error: null });
    await markAnalyzing(client, "job-1", true);
    expect(rpc).toHaveBeenCalledWith("mark_analysis_running", { p_job: "job-1", p_running: true });
  });

  it("clears the mark when the run finishes", async () => {
    const { client, rpc } = fakeClient({ data: null, error: null });
    await markAnalyzing(client, "job-1", false);
    expect(rpc).toHaveBeenCalledWith("mark_analysis_running", { p_job: "job-1", p_running: false });
  });

  it("resolves when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    await expect(markAnalyzing(client, "job-1", true)).resolves.toBeUndefined();
  });

  it("resolves when the rpc returns an error", async () => {
    const { client } = fakeClient({ data: null, error: { message: "permission denied" } });
    await expect(markAnalyzing(client, "job-1", false)).resolves.toBeUndefined();
  });
});
