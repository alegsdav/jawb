# UI constraints that come from the platform

Small rules the browser or a device imposes, which the code can't show:

- **iOS keyboard:** focus moves to an input inside the tap handler itself, because iOS only opens the on-screen keyboard for focus during a user gesture (`src/app/(app)/jobs/[id]/page.tsx`).
- **Job tab title:** the job's browser-tab title is set on the server (`src/app/(app)/jobs/[id]/layout.tsx`), so the first paint has it. A client effect alone runs after the root's "Jawb" title and can lose. RLS limits the row to the signed-in user; a missing or unreadable job falls back to a plain title.
- **Phones force 16px in fields:** `globals.css` sets form fields to 16px on phones (smaller text makes iOS zoom in on focus). An input sized by a hidden copy of its text uses the same 16px for that copy, or the field and its text drift apart (`src/components/job/JobOverview.tsx`).
- **Textarea width:** a textarea's default 20 columns would size its grid cell, so the job title's textarea sets `cols={1}` and `w-full` and lets the hidden copy of its text set the width (`src/components/job/JobOverview.tsx`).
- **Phone layout on the job page:** the page's column fills the viewport above the bottom tab bar (`100dvh` minus the header and the app layout's `pb-16`), so no grey band shows under the document; change those together. The menu bar wraps at phone width so each menu popup stays about 224px wide, inside the screen (`src/app/(app)/jobs/[id]/page.tsx`).
- **Cover letter highlight layer:** the letter's text color comes from the page, not the shared box classes, because the highlight layer behind it is transparent text that must line up with it (`src/components/job/JobTabs.tsx`).
