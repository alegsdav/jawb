# The pre-apply check allows "had had" and "that that"

The pre-apply check (`src/lib/preApplyCheck.ts`) flags a doubled word and offers a one-tap fix that deletes the extra copy. "had had" and "that that" are often correct English ("the team had had to rebuild", "the problem that that caused"), and the fix made those sentences wrong (JAWB-79).

So an exact pair of either word is not flagged (`CORRECT_DOUBLES`). The check doesn't read the grammar around it, so a real "that that" typo is missed too. We accept that: deleting a correct word is worse than missing a rare typo, which the student can still see.

## Consequences

- A run of three or more ("had had had", "the the the") is still flagged, and its fix keeps only the first word.
- Add a word to `CORRECT_DOUBLES` only when a doubled form is common and correct. Don't remove these two without a grammar-aware check.
