# An analysis runs once per job

Analyses are paid AI calls, and the server keeps running one after the page that started it is reloaded or closed. The job page claims the run in `public.analysis_runs` (migration 0014), per job, with `claim_analysis_run`. The claim is atomic: one caller wins, and gets a per-run token. A run older than 3 minutes, or the caller's own previous run, can be taken over. Another tab or device that loses the claim waits for that run's result instead of starting a second one (`src/app/(app)/jobs/[id]/page.tsx`). Finishing deletes only the caller's own run, by token. If the route didn't save the result to `jobs.analysis`, the row is left in place, so the waiters can pick up the result from the job once autosave writes it. A waiter re-reads the job before it starts its own run, and treats a failed status read as "still unknown, keep waiting".

## Consequences

- Until migration 0014 runs, the page can't see runs from other tabs or devices and may start a second run.
- A mark left behind by a closed tab expires after 3 minutes.
