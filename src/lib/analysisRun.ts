import type { SupabaseClient } from "@supabase/supabase-js";

export const ANALYZING_MAX_MS = 3 * 60_000;
export const RPC_TIMEOUT_MS = 3000;

export type RunState =
  | { kind: "idle" }
  | { kind: "running"; since: number }
  | { kind: "failed"; error: string | null }
  | { kind: "unknown" };

export type Claim =
  | { kind: "claimed"; runId: string }
  | { kind: "busy"; since: number }
  | { kind: "failed"; error: string | null }
  | { kind: "unknown" };

async function withTimeout<T>(call: () => PromiseLike<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), RPC_TIMEOUT_MS);
  });
  const attempt = new Promise<T | undefined>((resolve) => resolve(call())).catch(() => undefined);
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function runState(supabase: SupabaseClient, jobId: string, now = Date.now()): Promise<RunState> {
  const res = await withTimeout(() => supabase.rpc("analysis_run_status", { p_job: jobId }));
  if (!res || res.error) return { kind: "unknown" };
  const status: unknown = res.data;
  if (status === null) return { kind: "idle" };
  if (typeof status !== "object") return { kind: "unknown" };
  const { age_ms: age, failed, error } = status as { age_ms?: unknown; failed?: unknown; error?: unknown };
  if (typeof age !== "number" || !Number.isFinite(age) || age < 0) return { kind: "unknown" };
  if (failed === true) {
    if (typeof error !== "string" && error !== null) return { kind: "unknown" };
    if (age >= ANALYZING_MAX_MS) return { kind: "idle" };
    return { kind: "failed", error };
  }
  if (failed !== undefined) return { kind: "unknown" };
  if (age >= ANALYZING_MAX_MS) return { kind: "idle" };
  return { kind: "running", since: now - age };
}

export async function claimAnalysis(
  supabase: SupabaseClient,
  jobId: string,
  prev: string | null,
  retry: boolean,
  now = Date.now(),
): Promise<Claim> {
  const res = await withTimeout(() =>
    supabase.rpc("claim_analysis_run", { p_job: jobId, p_prev: prev, p_max_ms: ANALYZING_MAX_MS, p_retry: retry }),
  );
  if (!res || res.error) return { kind: "unknown" };
  const data: unknown = res.data;
  if (typeof data !== "object" || data === null) return { kind: "unknown" };
  const { run_id: runId, age_ms: ageMs, failed, error } = data as {
    run_id?: unknown;
    age_ms?: unknown;
    failed?: unknown;
    error?: unknown;
  };
  if (typeof runId === "string") return { kind: "claimed", runId };
  if (failed === true) {
    if (typeof error !== "string" && error !== null) return { kind: "unknown" };
    return { kind: "failed", error };
  }
  if (typeof ageMs === "number" && ageMs >= 0) {
    return { kind: "busy", since: now - Math.min(ageMs, ANALYZING_MAX_MS) };
  }
  return { kind: "unknown" };
}

export async function finishAnalysis(supabase: SupabaseClient, jobId: string, runId: string): Promise<void> {
  await withTimeout(() => supabase.rpc("finish_analysis_run", { p_job: jobId, p_run: runId }));
}

export async function failAnalysis(supabase: SupabaseClient, jobId: string, runId: string, error: string): Promise<void> {
  await withTimeout(() => supabase.rpc("fail_analysis_run", { p_job: jobId, p_run: runId, p_error: error }));
}
