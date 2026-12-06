# An analysis runs once per job

Superseded by [ADR 0031](0031-the-job-page-runs-the-fit-check-on-every-open.md): the one-shot analysis is gone. The claim mechanism below still guards the fit check's run.

Analyses are paid AI calls, and the server keeps running one after the page that started it is reloaded or closed. The job page claims the run in `public.analysis_runs` (migration 0014), per job, with `claim_analysis_run`. The claim is atomic: one caller wins, and gets a per-run token. A run older than 3 minutes, or the caller's own previous run, can be taken over. Another tab or device that loses the claim waits for that run's result instead of starting a second one (`src/app/(app)/jobs/[id]/page.tsx`). Finishing deletes only the caller's own run, by token. If the route didn't save the result to `jobs.analysis`, the row is left in place, so the waiters can pick up the result from the job once autosave writes it. A waiter re-reads the job before it starts its own run, and treats a failed status read as "still unknown, keep waiting".

A failed run is recorded on its row instead of deleted (migration 0016). For 3 minutes after the failure, the automatic first run and any tab or device waiting on the job show the recorded error instead of starting a paid retry. Only a run the student starts by hand takes the job over before then.

## Consequences

- Until migration 0014 runs, the page can't see runs from other tabs or devices and may start a second run.
- A mark left behind by a closed tab expires after 3 minutes.
- A run is recorded as failed when its own page sees an error, even if the request only dropped on the way back and the server still saves the analysis. Waiting tabs then show the error, and the analysis appears when the job next refreshes.
- Migration 0016 replaces 0014's claim function with one that takes `p_retry`. Re-running 0014 after 0016 brings back the 3-argument version next to it, and PostgREST then rejects claim calls as ambiguous. Run 0016 again after 0014 if 0014 is ever re-run.
