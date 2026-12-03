# An analysis runs once per job

Analyses are paid AI calls, and the server keeps running one after the page that started it is reloaded or closed. The job page records the run it started in localStorage, per job, so a page opened meanwhile waits for that run's result instead of starting a second one (`src/app/(app)/jobs/[id]/page.tsx`).

## Consequences

- When browser storage is blocked (private browsing), the mark can't be written and a reopened page may start a second run. JAWB-7 moves the mark to the server.
