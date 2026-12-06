# The tutor's rules are built from the shared prompt fragments

The master resume review (`src/lib/prompts.ts`) and the Resume Tutor (`src/lib/tutor/prompt.ts`) both tell the model how to judge a resume. When each kept its own copy of the rules, the two drifted: the same rule was worded differently, and a fix to one did not reach the other.

So the shared rule text lives in `src/lib/promptRules.ts`. `RULES` and `MASTER_RUBRIC` in `prompts.ts` and `TUTOR_JUDGMENT` in `tutor/prompt.ts` are composed from it; the tutor's own detail (such as "varied from bullet to bullet") stays in `tutor/prompt.ts`. The tutor's resume text is the one renderer in `src/lib/resume.ts` (`resumeToPromptText`, with `tagIds`), not a second copy of the line-by-line loop.

Don't copy these back into a prompt by hand. Change the fragment, and both callers pick it up.

## Consequences

- A rule that should match in both prompts is changed in `promptRules.ts` once. A rule that only one prompt needs (for example the review's "add a question" placeholder rule, or the tutor's structural-edit rules) stays in that prompt's file.
- The tutor's rules and the review's rules are not identical by design: the tutor can propose new bullets and add entries, and the review never suggests adding content. Those rules stay separate.
- `tests/resume-prompt-text.test.ts` pins the output of both renderers on one fixture, so a change to the shared renderer shows up as a test failure, not as a silent change to the tutor's action ids.
