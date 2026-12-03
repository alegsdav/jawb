# Numbers in AI rewrites come from the student

A resume must not contain invented figures. A number in an AI rewrite of a bullet must appear, with the same unit, in that bullet's own text, the student's facts or their answers; any other number becomes a `[placeholder]` plus a question for the student. `guardAnalysisNumbers` applies this to analyses in `src/app/api/analyze/route.ts`, and the tutor uses the same rules in `src/lib/tutor/numbers.ts`.

The same rule covers the other AI text a student can send out:

- **Cover letters** (`guardCoverLetter`, `src/lib/analysis.ts`, used by `src/app/api/cover-letter/route.ts`): a number about the candidate must come from the resume's bullets, the facts or the answers. A number from the posting stays only in a sentence that restates the posting (no "I", "my" or "we").
- **Coach examples** (`src/lib/coaching.ts`, `src/app/api/coach/examples/route.ts`): every metric in an example bullet must be a `{{bN}}` blank for the student to fill, and an example with any other number not in the student's own text is dropped.
