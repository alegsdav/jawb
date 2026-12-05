# The job page runs the fit check on every open

This replaces the one-shot analysis in ADR 0008. The job tutor needs the posting breakdown and the match map, and the match map goes stale whenever the copy changes. So the job page calls `POST /api/jobs/[id]/prep` each time a job is opened (`src/app/(app)/jobs/[id]/page.tsx`). Prep reuses a stored breakdown and match map that are still fresh, with no AI call. It rebuilds the breakdown when the posting text changed, and the match map when the copy, facts or library changed.

The page still holds the claim in `public.analysis_runs`, as in ADR 0008, so two tabs or devices never pay for the same rebuild. A tab that loses the claim waits for the other run to end, then claims again and calls prep. That second call is cheap, because the other run saved fresh results. If the other run failed, a waiter that didn't start by hand shows the recorded error instead of retrying.

## Consequences

- The tutor pane mounts once a match map exists, from storage or from prep. A failed or running prep doesn't hide a tutor that already has one.
- An applied job skips prep until "Keep editing" is on.
- `jobs.analysis` is no longer read or written by the job page. JAWB-47 deletes the old analysis path and marks ADR 0008 superseded.
