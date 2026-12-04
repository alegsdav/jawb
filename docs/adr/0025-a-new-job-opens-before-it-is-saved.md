# A new job opens before it is saved

Pressing Add job goes straight to `/jobs/new`, a page that exists only in the browser. It shows the blank job shell and
an "Untitled" row while the server reads and saves the posting. It becomes `/jobs/<id>` when the server answers
(`src/components/PendingJobProvider.tsx`, spec `docs/specs/add-job-instant-open.md`). The wait is a link fetch and an
AI read, often several seconds, and a loader in the add box made adding feel slow.

This is an exception to ADR 0017 (pages paint whole after their first read): the page paints before any data exists,
and only its name fills in. Every other page still paints whole.

No job row is created early. Intake must still be able to refuse a closed posting or a duplicate without leaving
anything behind, so a failed add only ever existed in the browser.

When an add fails, the reason shows on `/jobs/new`, with an add box to try again there. It never shows in the sidebar
or dashboard boxes, which only report typos they catch before sending.

## Consequences

- `/jobs/new` sets its tab title in its own layout. The server can still set it, as ADR 0018 asks, because it is
  always "Untitled".
- A reload during an add loses the pending page. If the server had already got far enough to save, the job shows up
  in the list on the next load.
- A new job's document shows a liquid orb (`src/components/ui/liquid-orb.tsx`) from the click until its first analysis is
  done, then the tailored resume with its highlights in one paint. Jobs that already have an analysis paint as ADR 0017
  says.
