import type { Job } from "./types";

export const inProgress = <T extends Pick<Job, "status" | "submitted_at">>(jobs: T[]) =>
  jobs.filter((j) => j.status === "to_apply" && !j.submitted_at);

export type ProgressSort = "deadline" | "updated";

export function sortInProgress<T extends Pick<Job, "deadline" | "updated_at">>(jobs: T[], by: ProgressSort): T[] {
  const recent = (a: T, b: T) => b.updated_at.localeCompare(a.updated_at);
  return [...jobs].sort((a, b) => {
    if (by === "deadline") {
      if (a.deadline && b.deadline && a.deadline !== b.deadline) return a.deadline.localeCompare(b.deadline);
      if (!!a.deadline !== !!b.deadline) return a.deadline ? -1 : 1;
      return recent(a, b);
    }
    return recent(a, b);
  });
}
