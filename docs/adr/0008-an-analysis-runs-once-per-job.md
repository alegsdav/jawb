# An analysis runs once per job

Analyses are paid AI calls, and the server keeps running one after the page that started it is reloaded or closed. The job page records the run it started in `public.analysis_runs` (migration 0014), per job, using the database clock, so a page opened meanwhile, in another tab or on another device, waits for that run's result instead of starting a second one (`src/app/(app)/jobs/[id]/page.tsx`).

## Consequences

- Until migration 0014 runs, the page can't see runs from other tabs or devices and may start a second run.
- A mark left behind by a closed tab expires after 3 minutes.
