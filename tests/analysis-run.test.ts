import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANALYZING_MAX_MS, RPC_TIMEOUT_MS, claimAnalysis, failAnalysis, finishAnalysis, runState } from "@/lib/analysisRun";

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
    const { client, rpc } = fakeClient({ data: { age_ms: 5000 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "running", since: 95000 });
    expect(rpc).toHaveBeenCalledWith("analysis_run_status", { p_job: "job-1" });
  });

  it("is idle when there is no run (null data)", async () => {
    const { client } = fakeClient({ data: null, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "idle" });
  });

  it("is idle when the run is at or past the maximum (stale)", async () => {
    const { client } = fakeClient({ data: { age_ms: ANALYZING_MAX_MS }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "idle" });
    const older = fakeClient({ data: { age_ms: ANALYZING_MAX_MS + 1 }, error: null });
    expect(await runState(older.client, "job-1", 100000)).toEqual({ kind: "idle" });
  });

  it("is failed with the recorded error while the failure is recent", async () => {
    const { client, rpc } = fakeClient({ data: { failed: true, error: "Gemini timed out", age_ms: 5000 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "failed", error: "Gemini timed out" });
    expect(rpc).toHaveBeenCalledWith("analysis_run_status", { p_job: "job-1" });
  });

  it("is failed with a null error when none was recorded", async () => {
    const { client } = fakeClient({ data: { failed: true, error: null, age_ms: 5000 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "failed", error: null });
  });

  it("is idle when the failure is at or past the maximum age", async () => {
    const { client } = fakeClient({ data: { failed: true, error: "boom", age_ms: ANALYZING_MAX_MS }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "idle" });
    const older = fakeClient({ data: { failed: true, error: "boom", age_ms: ANALYZING_MAX_MS + 1 }, error: null });
    expect(await runState(older.client, "job-1", 100000)).toEqual({ kind: "idle" });
  });

  it("is unknown for a negative age", async () => {
    const { client } = fakeClient({ data: { age_ms: -1 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown for a non-number age", async () => {
    const { client } = fakeClient({ data: { age_ms: "5000" }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown for a status that is not an object", async () => {
    const { client } = fakeClient({ data: "5000", error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown for a failure with a non-text error", async () => {
    const { client } = fakeClient({ data: { failed: true, error: 42, age_ms: 5000 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown for a failure flag that is not true", async () => {
    const { client } = fakeClient({ data: { failed: "yes", error: null, age_ms: 5000 }, error: null });
    expect(await runState(client, "job-1", 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown on an rpc error, including a missing function", async () => {
    const { client } = fakeClient({ data: null, error: { message: "function analysis_run_status does not exist", code: "42883" } });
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
  it("is claimed with the new run token, passing the previous token, the maximum age and the retry flag", async () => {
    const { client, rpc } = fakeClient({ data: { run_id: "run-new" }, error: null });
    expect(await claimAnalysis(client, "job-1", "run-old", true, 100000)).toEqual({ kind: "claimed", runId: "run-new" });
    expect(rpc).toHaveBeenCalledWith("claim_analysis_run", {
      p_job: "job-1",
      p_prev: "run-old",
      p_max_ms: ANALYZING_MAX_MS,
      p_retry: true,
    });
  });

  it("passes retry as false for the automatic run", async () => {
    const { client, rpc } = fakeClient({ data: { run_id: "run-new" }, error: null });
    await claimAnalysis(client, "job-1", null, false, 100000);
    expect(rpc).toHaveBeenCalledWith("claim_analysis_run", { p_job: "job-1", p_prev: null, p_max_ms: ANALYZING_MAX_MS, p_retry: false });
  });

  it("is busy since the run's start when another run holds the job", async () => {
    const { client } = fakeClient({ data: { age_ms: 5000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, true, 100000)).toEqual({ kind: "busy", since: 95000 });
  });

  it("clamps a busy age to the maximum", async () => {
    const { client } = fakeClient({ data: { age_ms: ANALYZING_MAX_MS + 60_000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, true, 100000)).toEqual({ kind: "busy", since: 100000 - ANALYZING_MAX_MS });
  });

  it("is failed with the recorded error when the last run failed and was not taken over", async () => {
    const { client } = fakeClient({ data: { failed: true, error: "Gemini timed out", age_ms: 5000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, false, 100000)).toEqual({ kind: "failed", error: "Gemini timed out" });
  });

  it("is failed with a null error when none was recorded", async () => {
    const { client } = fakeClient({ data: { failed: true, error: null, age_ms: 5000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, false, 100000)).toEqual({ kind: "failed", error: null });
  });

  it("is unknown for a failure with a non-text error", async () => {
    const { client } = fakeClient({ data: { failed: true, error: 42, age_ms: 5000 }, error: null });
    expect(await claimAnalysis(client, "job-1", null, false, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the age is null", async () => {
    const { client } = fakeClient({ data: { age_ms: null }, error: null });
    expect(await claimAnalysis(client, "job-1", null, true, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown on an rpc error", async () => {
    const { client } = fakeClient({ data: null, error: { message: "permission denied" } });
    expect(await claimAnalysis(client, "job-1", null, true, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    expect(await claimAnalysis(client, "job-1", null, true, 100000)).toEqual({ kind: "unknown" });
  });

  it("is unknown when the rpc does not answer in time", async () => {
    vi.useFakeTimers();
    const { client } = fakeClient(() => new Promise<RpcResult>(() => {}));
    const claim = claimAnalysis(client, "job-1", null, true, 100000);
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS);
    expect(await claim).toEqual({ kind: "unknown" });
  });
});

describe("failAnalysis", () => {
  it("fails only the run with this token, recording the error", async () => {
    const { client, rpc } = fakeClient({ data: null, error: null });
    await failAnalysis(client, "job-1", "run-1", "Gemini timed out");
    expect(rpc).toHaveBeenCalledWith("fail_analysis_run", { p_job: "job-1", p_run: "run-1", p_error: "Gemini timed out" });
  });

  it("resolves when the rpc rejects", async () => {
    const { client } = fakeClient(() => Promise.reject(new Error("network down")));
    await expect(failAnalysis(client, "job-1", "run-1", "boom")).resolves.toBeUndefined();
  });

  it("resolves when the rpc returns an error", async () => {
    const { client } = fakeClient({ data: null, error: { message: "function fail_analysis_run does not exist" } });
    await expect(failAnalysis(client, "job-1", "run-1", "boom")).resolves.toBeUndefined();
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
