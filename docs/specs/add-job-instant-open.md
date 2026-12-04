# Adding a job opens it at once (JAWB-57)

Status: **building** (2026-12-04). Owner decision the same day: failures show on the new page, not in the add boxes.

## Goal

Pressing Add job opens the new job's page on the next frame, named "Untitled". The page becomes the real job when the
server has read and saved it. If the add fails, the page says what went wrong in a plain heading and offers an add box
right there, so the student can try again on the same page.

## Flow

1. The student types a link or pastes a description in the sidebar's add box or the dashboard's, and presses Add job
   (Enter in the sidebar).
2. Typos the box can catch on its own (one stray word, a half-typed link; `classifyOneBox` returns `error`) still show
   under the box, as today. Nothing opens: nothing was added.
3. Anything else opens at once:
   - The box clears (and its saved draft too) and, in the sidebar, closes.
   - The app goes to `/jobs/new` with `router.push`.
   - An **Untitled** row appears at the top of the sidebar's Jobs list, selected.
   - The browser tab says "Untitled · Jawb".
   - The page shows the blank job shell (`EditorSkeleton kind="job"`), the same one you see when switching jobs.
4. **Success:** `/api/intake` answers `{ id, company, title }`.
   - The Untitled row's label flows into the job's name (`jobLabel`), word by word, as FlowText does.
   - If the student is still on `/jobs/new`, the app goes to `/jobs/<id>` with `router.replace`, so Back skips
     `/jobs/new`.
   - `jawb:jobs-changed` fires, so the sidebar and dashboard lists reload. The real row takes the place of the Untitled
     row with the same label.
5. **Failure:** the page stays at `/jobs/new` and the Untitled row stays. The page swaps the job shell for the failure
   view (below). Adding from its box reuses the same page and row and goes back to step 3.
6. **Leaving:** if the student leaves `/jobs/new` while the add is still running, the add carries on. Its row stays
   Untitled until the name arrives, and nothing moves the student. If it then fails, or if the student leaves a failed
   page, the row goes away. Nothing was saved.
7. A second add while one is running replaces the pending one on the page. The first still finishes in the background:
   on success its job shows up in the lists (via `jawb:jobs-changed`), and a failure is dropped.
8. Opening `/jobs/new` with no add in progress (a reload, a typed address) goes to `/` with `router.replace`. A reload
   loses the pending add. If the server had already got far enough to save, the job shows in the list on the next load.

The paste step leaves the add boxes. A paste-only site such as LinkedIn is sent like any link: intake refuses it at
once, before any fetch, with `pasteOnly`. The page then asks for the description. Duplicates are left to the server for
the same reason: it checks the link before fetching anything. The boxes no longer check duplicates or offer
"Open it / Add anyway".

## The failure view

At `/jobs/new`, in place of the job shell: a centred column, about `max-w-md`, a third of the way down.

- A big plain heading: `text-2xl font-semibold`, `text-fg`, no icon and no colour.
- One sentence under it in `text-muted`.
- The add box under that, with its button.

Its `<h1>` takes focus when the view appears, so screen readers read it. The view has no `role="alert"`: the focus already announces it, and an alert would read the whole form too.

| Case | Intake answer | Heading | Sentence | Box |
| --- | --- | --- | --- | --- |
| Closed | 410 `closed` | This posting is closed | `CLOSED_MESSAGE`: "This posting isn't open anymore, so it wasn't added." | Empty one-box |
| A list of jobs | 410 `closed`, `listing` | That link is a list of jobs | `LISTING_MESSAGE` | Empty one-box |
| Already added | 409 `duplicate` | Already on your list | "You added this job on {date}." (`addedOn`) | "Open it" (primary) and "Add anyway" (sends the same body with `force`). Below them, an empty one-box |
| Login site | 422 `pasteOnly` | {Site} needs a login | "Copy the job description from the posting and paste it below. The link is kept." | Paste mode: link filled in, description empty |
| Unreadable link | 422, not `pasteOnly`, the add was a link | Couldn't read this page | The server's message | Paste mode: link filled in, description empty |
| Anything else (network, 5xx, signed out, bad text) | other | Something went wrong | The server's message, or `GENERIC_MESSAGE` | One-box with the sent link or text put back |

The intake route adds `listing: true` to the 410 it sends for `LISTING_MESSAGE`, so the page needs no matching on the
message text. `ApiResult` gains `listing?: true`.

## Where it lives

- **`src/lib/pendingJob.ts` (pure, tested):**
  - Types:
    - `PendingJob = { key: string; body: IntakeBody } & ({ status: "adding" } | { status: "named"; id: string; label: string } | { status: "failed"; failure: AddFailure })`
    - `AddFailure = { kind: "closed" | "listing" | "duplicate" | "pasteOnly" | "unreadable" | "other"; heading: string; message: string; dup?: { id: string; created_at: string }; site?: string; link?: string }`
  - `failureFromIntake(result, body)`: maps an `ApiResult` to an `AddFailure`, following the table.
  - `UNTITLED = "Untitled"`.
- **`src/components/PendingJobProvider.tsx`:** a context in `AppShell`, around the sidebar and the page, so it outlives
  route changes.
  - `useAddJobFlow()` exposes `pending` and `start(body, force?)`.
  - `start` makes a new key, sets `adding`, pushes `/jobs/new` (unless already there), and posts to `/api/intake`.
  - When the answer comes back, it only touches the state if the key still matches, apart from firing
    `jawb:jobs-changed` on success.
  - It clears a `failed` pending when the path leaves `/jobs/new`, and clears a `named` pending once the sidebar's next
    load has the id (or after 2 s).
- **`src/app/(app)/jobs/new/page.tsx` and `layout.tsx`:** the static segment wins over `[id]`. The layout exports
  `metadata = { title: "Untitled · Jawb" }`, set on the server as ADR 0018 wants. The page renders the job shell, the
  failure view, or a redirect to `/`.
- **`src/lib/useAddJob.ts`:** keeps the box state (mode, input, link, desc, draft, local error). `send` calls the flow's
  `start` and clears the box. The `busy`, `dup` and `closedMsg` state and the `existing` option go away. It takes an
  optional initial state, so the failure view can open in paste mode with the link filled in.
- **`src/components/SidebarAddJob.tsx` and `src/components/AddJobForm.tsx`:** one-box only, with no loading,
  duplicate, closed-dialog or paste UI. The dashboard keeps drag and drop and the "Matches for you" preview.
- **`src/components/Sidebar.tsx`:** renders the pending row (not a link, `aria-current="page"` while on `/jobs/new`)
  at the top of the Jobs section, which now shows when the only job is the pending one. On `named` the label uses a
  span version of FlowText. The row has no "More" menu.
- **`src/app/api/intake/route.ts`:** returns `{ id, company, title }` and sends `listing: true`. Nothing else changes.

## Out of scope

- What the document area shows while you wait: JAWB-58, the orb.
- Phones have no sidebar, so there is no row there. The page and the tab title say Untitled.

## Done when

- `tests/pending-job.test.ts` covers `failureFromIntake` for every row of the table, and the key rule: a stale answer
  doesn't change the state.
- `tests/add-job.test.ts` still passes, with cases for what moved.
- An intake test checks the 200 body has `company` and `title`, and that the listing 410 has `listing: true`.
- On the preview, from both the sidebar and the dashboard:
  - The page opens before the request returns.
  - Untitled flows into the name and the URL becomes `/jobs/<id>`.
  - A closed posting, a LinkedIn link, a link already on the list, and a typo each behave as described above.
  - Leaving a failed page removes its row.
