# Bullet ids are stable across the master, tailored copies, analyses and facts

A bullet keeps its id wherever its text goes, because everything that refers to a bullet does so by id: a job's "changes vs master", pulling master edits into a tailored copy, an analysis's feedback, and facts linked to a bullet.

- A job's tailored copy starts as a clone of the master with the same ids (`src/app/(app)/jobs/[id]/page.tsx`).
- Re-importing a resume merges onto the existing master with `reconcileIds` instead of replacing it, so ids survive (`src/app/(app)/resume/page.tsx`).
- Analyses saved before bullets carried an `original` text use the bullet texts from when the job page loaded as their baseline.
