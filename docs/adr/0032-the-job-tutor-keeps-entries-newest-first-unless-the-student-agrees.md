# The job tutor keeps entries newest first unless the student agrees

Recruiters read each section of a resume as a timeline. When the job tutor reorders a copy by relevance to the posting, moving an older entry above a newer one breaks that timeline and can look like a mistake. Sometimes it is worth it (an older internship that matches the posting far better), but that is the student's call.

So in job scope, `validateAction` refuses a `move_entry` that turns a section that is newest first into one that isn't, unless the action sets `break_order`. The prompt tells the tutor to ask first and set `break_order` only once the student agrees. End dates come from `dateEndKey` (`src/lib/tutor/chronology.ts`); an entry whose dates it can't read doesn't block a move.

## Consequences

- A section already out of order on the copy can be reordered freely.
- Bullets and whole sections have no dates, so `reorder_bullets` and `move_section` are unaffected.
- On the master, `move_entry` is unchanged.
- Several moves in one message are checked one after another: the runtime updates the section order after each accepted move or removal (`recordEntryMove`, `recordEntryRemoval`), and a `break_order` in the same message as a refused move is refused, so the tutor has to ask first.
- `add_entry` and `replace_entry` can still place an entry out of date order; only moves are checked.
