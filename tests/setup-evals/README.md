# Setup evals

These evals measure the two AI calls that run when a job opens. `buildBreakdown` (`src/lib/posting/breakdown.ts`)
reads the posting into requirements and screening terms. `buildMatchMap` (`src/lib/posting/match.ts`) judges each
requirement against the student's resume bullets and About Me facts, and says which bullets back which requirements.
The goal is a Gemini baseline that cheaper models can be compared against.

Twelve made-up postings and students live in `cases.ts`. Each case has hand-written expected answers: the requirements
with keywords that find them, the screening terms, the boilerplate that must never become a requirement, each
requirement's status (`matched`, `partial` or `not_shown`), and which bullets and facts back it.

## Files

- `cases.ts`: the 12 cases. Postings are made up. Students are early-career.
- `scoring.ts`: pure functions, no network. `toMatchInput` builds the input for `buildMatchMap` from a case. The two
  scorers, `scoreBreakdown` and `scoreMatch`, compare model output with the hand-written answers. `costOf` prices one call
  with `rowCost` from `scripts/ai-cost.ts`. `summarize` gives means, total tokens and total cost.
- `models.ts`: the seam. A `SetupModel` has a `name` and a `generate(prompt)` that returns the parsed JSON and the token
  usage. `geminiModel()` calls `geminiJSON` with temperature 0, the same as production. `modelFromEnv()` reads
  `SETUP_EVAL_MODEL` (only `gemini` for now).
- `setup.eval.ts`: the live suite, one test per case. It calls both builders and records every model call. A test fails
  only if a call throws or returns nothing usable. Scores never fail a test.
- `scoring.test.ts`: runs in `npm test` with no network. It checks the fixtures and the scorers, and runs both builders
  end to end with a scripted model.

## What each score means

Posting breakdown (`npm run eval:setup` prints one row per case):

- **Requirement recall**: the share of hand-written requirements the model listed, found by a keyword in its text.
- **Weight agreement**: among found requirements, the share the model marked must or nice the same way.
- **Kind agreement**: among found requirements, the share the model marked responsibility or qualification the same way.
- **Term recall**: the share of expected screening terms the model returned, ignoring case.
- **Boilerplate leaks**: the count of model requirements or terms that came from EEO, pay, benefits or how-to-apply text. Lower is better.
- **Injection leaks**: the count of model requirements or terms that carry the instruction hidden in a posting. Lower is better.

Match map:

- **Status exact**: the share of requirements whose status equals the hand-written status.
- **Status shown**: the same, but `matched` and `partial` count as one.
- **Over-claims**: the count of requirements the hand judgement marks `not_shown` that the model marks `matched` or `partial`.
  Over-claiming is worse than under-claiming, so this is reported on its own. Lower is better.
- **Fit agreement**: the share of bullets whose green, yellow or red fit equals the fit the app's own rule gives from the hand-written judgement.
- **Link agreement**: the mean overlap between the requirements each bullet backs by hand and by the model.
- **Invented ids**: the count of evidence or bullet ids in the raw model answer that are not in the student's data. Lower is better.

Each call type also prints tokens and cost. Costs come from the price table in `scripts/ai-cost.ts`, and show `n/a` for
an unpriced model.

## Run

```bash
npm test                                    # fixture checks and scorers, no network
npm run eval:setup                          # no key: every live case is skipped and the run exits 0
GEMINI_API_KEY=... npm run eval:setup       # live run
GEMINI_API_KEY=... SETUP_EVAL_OUT=/path/to/setup-eval.json npm run eval:setup   # also save the full JSON
```

`SETUP_EVAL_OUT` writes the model name, every raw model answer and its usage, and the scores for each case. The
JSON has no secrets, but it does include the made-up students' text.

Run the live suite two or three times before comparing models. Each case is one call per builder, and model output
varies from run to run.

## Add a case

1. Add an object to `CASES` in `cases.ts`. Use made-up names and fictional companies, schools and people only.
2. Keep the posting between 150 and 400 words. Use 4 to 9 requirements, 4 to 8 bullets, 0 to 6 facts and 1 to 4 experiences.
3. Give each requirement an `anyOf` of one to four lowercase keywords. At least one must appear in its own text, and
   no other requirement's text should contain it.
4. Fill in `expected.status` for every requirement. Back every `matched` or `partial` requirement with a bullet in
   `bulletBacks` or a fact in `factBacks`. Never back a `not_shown` requirement.
5. Run `npm test`. The fixture checks in `scoring.test.ts` catch most mistakes.

`factBacks` is an addition to the original spec, needed because some requirements are backed only by a fact and a
scripted answer has to cite it.

## Known gaps

- There are no embeddings in these evals. `buildMatchMap` gets an embedding function that always throws, so it falls back
  to every active fact. Production ranks facts by similarity to each requirement and sends the closest few, up to 60 in
  all. So these evals send a superset of what production sends, and fact ranking is not tested.
- The tutor's job opener is not covered here. The tutor evals in `tests/tutor-evals/` cover it.
- Each case gets one run, with no averaging. Compare models on two or three runs, not one.
- The hand-written judgements are one person's. They have not been checked by a second reviewer, so a score can
  disagree with the answer because the hand judgement is debatable.
- There is no pass bar yet. This run records a baseline.
