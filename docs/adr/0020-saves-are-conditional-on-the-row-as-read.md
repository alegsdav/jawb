# Saves are conditional on the row as it was read

Update (JAWB-47): `/api/analyze` is gone; what this says about it no longer applies. The rule holds for every other route and save named here.

A student can have the same job open on two devices, and an analysis or cover letter takes long enough for the other device to save meanwhile. So no write overwrites a row blindly: every save of a job or a tailored copy is conditional on the `updated_at` this tab last read, and a stale save is merged instead of winning.

- The job page saves the job and its tailored copy conditionally. On a clash it three-way merges and saves the merge; when both sides changed the same line it stops and shows the conflict banner (`src/app/(app)/jobs/[id]/page.tsx`, `saveTailoredDocument`).
- `/api/analyze` and `/api/cover-letter` save their result only over the row as they read it. If it changed while the AI ran, `/api/analyze` re-reads it, carries the stored answers over and tries once more; otherwise the route answers `saved: false` and the page stores the result itself through its own conditional save.

## Consequences

- On the job page, every read-merge-write of the job and its tailored copy runs one at a time, in order, through `serial`. `applyServerJob` merges a re-read row into the screen and must only run inside `serial`, or a save can interleave with the merge.
- Optional job columns that this database doesn't have yet (migrations 0002 and 0003) are collected in `missingCols` when the row loads and are never written, so a database behind on migrations keeps saving.
- While a conflict is open nothing is saved, so the page asks before the tab closes (`beforeunload`).
- Picking a side in the conflict banner sets a new object (`{ ...merged }`), not the same value, so the autosave sees a change and writes it on top of the other device's version (job page and `src/app/(app)/resume/page.tsx`).
- A job renamed from the sidebar is taken in as the server's copy, not as a local edit, so the autosave doesn't write the old row back over it.
- The page saves the tailored copy before calling `/api/analyze`, because the route analyzes the saved copy. "Reset to master resume" stops if that save fails, so it never analyzes the copy it was replacing.
