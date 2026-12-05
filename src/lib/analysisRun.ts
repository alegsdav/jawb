import type { SupabaseClient } from "@supabase/supabase-js";

export const ANALYZING_MAX_MS = 3 * 60_000;

export async function analyzingSince(supabase: SupabaseClient, jobId: string, now = Date.now()): Promise<number | null> {
  const { data, error } = await supabase.rpc("analysis_run_age_ms", { p_job: jobId });
  if (error || typeof data !== "number") return null;
  if (data < 0 || data >= ANALYZING_MAX_MS) return null;
  return now - data;
}

export async function markAnalyzing(supabase: SupabaseClient, jobId: string, running: boolean): Promise<void> {
  await supabase.rpc("mark_analysis_running", { p_job: jobId, p_running: running }).then(
    () => undefined,
    () => undefined,
  );
}
