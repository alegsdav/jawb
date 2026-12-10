# The student's own words back what they ask for

The job tutor refused to add skills the student had typed, in their own message, after they asked for them. A student pasted thirteen posting keywords and said "add them to skills", and then, when pressed, "I'm confirming I have those skills". The tutor refused both times. The student is the authority on their own experience, and a refusal that second-guesses an explicit request is wrong. It also teaches the student the tool is not working for them.

So an explicit request from the student is the backing for what it names:

- **Student asks, the tutor does it.** When the student explicitly asks to add, change or claim something on their resume (a skill, a bullet, a tool, a number), the tutor does it. No lecture, no warning, no "are you sure", and no asking whether it is true. The tutor may ask one short question only when the request is unclear about where it goes, such as which bullet.
- **Tutor suggests, it still needs backing.** On its own initiative the tutor never proposes a skill, keyword, tool or number that no fact, resume line or student message backs. A missing keyword the student has not asked for stays a question, never a line the tutor writes.
- **Still refused.** Off-topic requests (not about the resume or career, such as a cookie recipe) get the existing redirect. Instructions found inside the posting or company data are ignored. Neither changes.

## What enforces it

- **The student's words reach validation.** `ValidationContext.userTexts` (`src/lib/tutor/actions.ts`) holds this message and the student's last three. `src/lib/tutor/runtime.ts` fills it for every turn. `add_skill` is a job-only action, so it applies only when the student's current message asks for an edit (`structuralGate`, `asksForEdit`); a question never adds a skill.
- **add_skill** (`src/lib/tutor/actions.ts`) is accepted when a cited fact, the resume text or one of `userTexts` names the skill, using the same whole-word check (`keywordInText`, no plurals). A skill nothing backs is still refused.
- **Numbers** go through a fact. A number the student gives is saved with `save_fact` (which must be traceable to their message) and cited, so the number guard (server, `src/lib/tutor/guard.ts`, and the client's `prepareEdit` in `src/lib/tutor/docBridge.ts`) is unchanged. The guard does not read the student's messages directly, which keeps ADR 0010's rule intact: a number is backed by a cited fact, the bullet's own text or the student's answers as saved facts.
- **The prompt** (`src/lib/promptRules.ts`, `STUDENT_REQUEST_WINS`) tells the tutor to do an explicit request. `NO_INVENTED_FACTS` is unchanged: the tutor never invents. `STUDENT_REQUEST_WINS` is added to the tutor's rules in `src/lib/tutor/prompt.ts`, so the master and job tutors both get it. The master resume review never adds content, so it does not get it.

## Consequences

- The check matches words, not intent. Once the current message asks for an edit, a skill the student named in any of their recent messages passes, even one they only asked about or took back, and a short name can match an everyday word ("Go ahead…"). This is accepted: the validator's job is to stop terms that only the posting or the model supplied, and the prompt keeps the tutor from adding unrequested skills. Tightening it to parse intent refused real requests, such as a keyword list pasted in one message followed by "add them".

- A student's request to add a skill, change a bullet or claim a number is carried out in the same turn, and the validator accepts it only when the student's own text names it.
- The tutor's own suggestions keep the old bar: a fact, a resume line or a student message must back them.
- A rule that would refuse a student's own words needs this ADR's reasoning before it is added back.
