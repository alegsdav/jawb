import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANALYZING_MAX_MS, RPC_TIMEOUT_MS, claimAnalysis, finishAnalysis, runState } from "@/lib/analysisRun";

type RpcResult = { data: unknown; error: unknown };

function fakeClient(result: RpcResult | (() => Promise<RpcResult>)) {
  const rpc = vi.fn(() => (typeof result === "function" ? result() : Promise.resolve(result)));
  return { client: { rpc } as unknown as SupabaseClient, rpc };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("runState", () => {
  it("is running since the database age, on the local clock", async () => {
    const { client, rpc } = fakeClient({ data: 5000, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "running", since: 95000 });
    expect(rpc).toHaveBeenCalledWith("analysis_run_age_ms", { p_job: "job-1" });
  });

  it("is idle when there is no run (null data)", async () => {
    const { client } = fakeClient({ data: null, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "idle" });
  });

  it("is idle when the run is at or past the maximum (stale)", async () => {
    const { client } = fakeClient({ data: ANALYZING_MAX_MS, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "idle" });
    const older = fakeClient({ data: ANALYZING_MAX_MS + 1, error: null });
    expect(await runState(older.client, "job-1", 100000)).toEqual({ kind: "idle" });
  });

  it("is unknown for a negative age", async () => {
    const { client } = fakeClient({ data: -1, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown for a non-number age", async () => {
    const { client } = fakeClient({ data: "5000", error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown on an rpc error, including a missing function", async () => {
    const { client } = fakeClient({ data: null, error: { message: "function analysis_run_age_ms does not exist", code: "42883" } });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc does not answer in time", async () => {
    vi.useFakeTimers();
    const { client } = fakeClient(() => new Promise<RpcResult>(() => {}));
    const state = runState(client, "job-1", 100000);
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
    expect(await state).toEqual({ kind: "unknown" });
  });
});

describe("claimAnalysis", () => {
  it("is claimed with the new run token, passing the previous token and the maximum age", async () => {
    const { client, rpc } = fakeClient({ data: { run_id: "run-new" }, error: null });
    expect(await claimAnalysis(client, "job-1", "run-old", 100000)).toEqual({ kind: "claimed", runId: "run-new" });
    expect(rpc).toHaveBeenCalledWith("claim_analysis_run", { p_job: "job-1", p_prev: "run-old", p_max_ms: ANALYZING_MAX_MS });
  });

  it("passes a null previous token when there is none", async () => {
    const { client, rpc } = fakeClient({ data: { run_id: "run-new" }, error: null });
    await claimAnalysis(client, "job-1", null, 100000);
    expect(rpc).toHaveBeenCalledWith("claim_analysis_run", { p_job: "job-1", p_prev: null, p_max_ms: ANALYZING_MAX_MS });
  });

  it("is busy since the run's start when another run holds the job", async () => {
    const { client } = fakeClient({ data: { age_ms: 5000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, 100000)).toEqual({ kind: "busy", since: 95000 });
  });

  it("clamps a busy age to the maximum", async () => {
    const { client } = fakeClient({ data: { age_ms: ANALYZING_MAX_MS + 60_000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, 100000)).toEqual({ kind: "busy", since: 100000 - ANALYZING_MAX_MS });
  });

  it("is unknown when the age is null", async () => {
    const { client } = fakeClient({ data: { age_ms: null }, error: null });
    expect(await claimAnalysis(client, "job-1", null, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown on an rpc error", async () => {
    const { client } = fakeClient({ data: null, error: { message: "permission denied" } });
    expect(await claimAnalysis(client, "job-1", null, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    expect(await claimAnalysis(client, "job-1", null, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc does not answer in time", async () => {
    vi.useFakeTimers();
    const { client } = fakeClient(() => new Promise<RpcResult>(() => {}));
    const claim = claimAnalysis(client, "job-1", null, 100000);
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
    expect(await claim).toEqual({ kind: "unknown" });
  });
});

describe("finishAnalysis", () => {
  it("finishes only the run with this token", async () => {
    const { client, rpc } = fakeClient({ data: null, error: null });
    await finishAnalysis(client, "job-1", "run-1");
    expect(rpc).toHaveBeenCalledWith("finish_analysis_run", { p_job: "job-1", p_run: "run-1" });
  });

  it("resolves when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    await expect(finishAnalysis(client, "job-1", "run-1")).resolves.toBeUndefined();
  });

  it("resolves when the rpc returns an error", async () => {
    const { client } = fakeClient({ data: null, error: { message: "permission denied" } });
    await expect(finishAnalysis(client, "job-1", "run-1")).resolves.toBeUndefined();
  });
});
