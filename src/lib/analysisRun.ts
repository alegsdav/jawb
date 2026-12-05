import type { SupabaseClient } from "@supabase/supabase-js";

export const ANALYZING_MAX_MS = 3 * 60_000;
export const RPC_TIMEOUT_MS = 3000;

export type RunState = { kind: "idle" } | { kind: "running"; since: number } | { kind: "unknown" };

export type Claim = { kind: "claimed"; runId: string } | { kind: "busy"; since: number } | { kind: "unknown" };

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
  const res = await withTimeout(() => supabase.rpc("analysis_run_age_ms", { p_job: jobId }));
  if (!res || res.error) return { kind: "unknown" };
  const age: unknown = res.data;
  if (age === null) return { kind: "idle" };
  if (typeof age !== "number" || !Number.isFinite(age) || age < 0) return { kind: "unknown" };
  if (age >= ANALYZING_MAX_MS) return { kind: "idle" };
  return { kind: "running", since: now - age };
}

export async function claimAnalysis(supabase: SupabaseClient, jobId: string, prev: string | null, now = Date.now()): Promise<Claim> {
  const res = await withTimeout(() =>
    supabase.rpc("claim_analysis_run", { p_job: jobId, p_prev: prev, p_max_ms: ANALYZING_MAX_MS }),
  );
  if (!res || res.error) return { kind: "unknown" };
  const data: unknown = res.data;
  if (typeof data !== "object" || data === null) return { kind: "unknown" };
  const { run_id: runId, age_ms: ageMs } = data as { run_id?: unknown; age_ms?: unknown };
  if (typeof runId === "string") return { kind: "claimed", runId };
  if (typeof ageMs === "number" && ageMs >= 0) {
    return { kind: "busy", since: now - Math.min(ageMs, ANALYZING_MAX_MS) };
  }
  return { kind: "unknown" };
}

export async function finishAnalysis(supabase: SupabaseClient, jobId: string, runId: string): Promise<void> {
  await withTimeout(() => supabase.rpc("finish_analysis_run", { p_job: jobId, p_run: runId }));
}
