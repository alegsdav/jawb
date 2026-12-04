import type { Job } from "@/lib/types";

type FirstRunJob = Pick<Job, "analysis" | "submitted_at" | "description">;

export function awaitsFirstAnalysis(job: FirstRunJob | null, resumeEmpty: boolean | null, analyzeError: string): boolean {
  return (
    job !== null &&
    !job.analysis &&
    !job.submitted_at &&
    job.description.trim() !== "" &&
    analyzeError === "" &&
    resumeEmpty !== true
  );
}
