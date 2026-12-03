# UI constraints that come from the platform

Small rules the browser or a device imposes, which the code can't show:

- **iOS keyboard:** focus moves to an input inside the tap handler itself, because iOS only opens the on-screen keyboard for focus during a user gesture (`src/app/(app)/jobs/[id]/page.tsx`).
- **Job tab title:** the job's browser-tab title is set on the server (`src/app/(app)/jobs/[id]/layout.tsx`), so the first paint has it. A client effect alone runs after the root's "Jawb" title and can lose. RLS limits the row to the signed-in user; a missing or unreadable job falls back to a plain title.
- **Cover letter highlight layer:** the letter's text color comes from the page, not the shared box classes, because the highlight layer behind it is transparent text that must line up with it (`src/components/job/JobTabs.tsx`).
