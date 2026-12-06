# The job tutor's opener is a light AI call

The job tutor writes one opening message the first time a student opens it on a job. It used to share `tutor_onboard` with the first review of the master resume, which is a heavy call (10 per 24 hours). A student comparing a dozen postings in an afternoon used up their heavy allowance on openers alone, and then couldn't import a resume.

The opener is one short `generateText` call over a breakdown the job page already computed. That is the size of the other light actions (job details, prep, cover letters). So it has its own action, `tutor_job_opener`, weighted `light` in `AI_WEIGHTS` (`src/lib/aiBudget.ts`). `tutor_onboard` stays heavy: the master review reads the whole resume.

When two requests race and the second finds an opener already saved, it saves nothing but is still charged. The model call really ran, and a refund would let parallel requests make many calls for the price of one.

## Consequences

- Don't point the opener back at `tutor_onboard` or make `tutor_job_opener` heavy. `docs/specs/tutor-v2.md` predates this split; its "keep `tutor_onboard` heavy" still holds for the master review only.
- The light limit message (`limitMessage` in `aiBudget.ts`) and `docs/features.md` name the job tutor's first message, so a change here changes what students are told.
- The database enforces one opener per job: the opener's `tutor_messages.id` is `jobOpenerMessageId(user, job)` in `src/lib/tutor/runtimeStore.ts`, a uuid hashed from the user's id and the job's id, so a second insert for that job fails with a unique violation and saves nothing (JAWB-81). If that id is already taken but the student's own thread is still empty, the row belongs to someone else, and the opener is saved under a random id instead. So another account that works out the id can only remove the duplicate check for that job, not block its opener. A student message that lands between the final thread check and the insert can still end up before the opener; that window is milliseconds wide and accepted. Two requests at the same moment can still both call the model, and both are charged.
