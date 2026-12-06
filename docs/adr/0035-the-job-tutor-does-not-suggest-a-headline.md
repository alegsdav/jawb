# The job tutor does not suggest a headline

The job tutor used to suggest a headline under the student's name on a job copy (`set_headline`, JAWB-40). Most student resumes don't have one, so the tutor had to write a title line the student might never have earned. It was also the only tutor edit that could claim a job title the student never held, and it could misplace lines: it could overwrite a location line under the name. The owner removed it on 2026-12-06 (JAWB-82).

A headline a student already applied is an ordinary paragraph in their job copy's header, so it stays as it is. Nothing is migrated.

## Consequences

- Don't add a headline action back without a check that it only uses titles the student really held.
- Tutor messages stored before the removal may still contain a `set_headline` action. It is no longer a job-only action, so the client never applies it. `isLegacyHeadline` and `legacyHeadlineLine` in `src/lib/tutor/useTutor.ts` (used by `ActionView`) check for it by name: one that was applied shows its saved note ("Edited this copy: Set the headline"), and one that was only suggested shows nothing. Keep that check until old threads no longer matter.
- Headlines students already applied stay as ordinary lines in their copy.
