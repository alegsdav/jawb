# A tailored copy never starts from an empty master

A job's tailored copy is a clone of the master resume, made on the job's first visit. While the master is empty no copy is made, since an empty copy would be a dead end with nothing to tailor, and a copy made before the master had content is started over from the master on the next visit (`src/app/(app)/jobs/[id]/page.tsx`). Without a copy the page's `resume` stays null and "Reset to master resume" refuses an empty master.
