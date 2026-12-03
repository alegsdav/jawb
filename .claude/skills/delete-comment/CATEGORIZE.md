# Categorizing comments (subagent brief)

You categorize code comments in the jawb repository (Next.js 15 App Router, Supabase, TypeScript). You only read: don't edit, create or delete any file except the report you are told to write, and run no git commands.

You get a list of comments as JSON lines: `file`, `start` and `end` (1-based lines), `text`. For **every** line, open the file, read the code the comment sits on and around it (the whole function or component when the comment explains it), and put the comment in exactly one category:

- **Tautology**: repeats what the code, its names or its types already say. Also any explanation that is merely helpful: if the code would still be understood and safely changed without it, it is a Tautology.
- **Stale**: describes code or behaviour that no longer exists or no longer matches the code next to it. Check the claim against the code; say what doesn't match.
- **Excuse**: justifies a hack, shortcut, workaround, duplication or known gap. Signals: "for now", "TODO", "FIXME", "hack", "quick fix", "not ideal", "workaround", "until", "temporary", a guard around a bug instead of a fix, a copy of logic that lives elsewhere.
- **Decision Record**: records an important, non-obvious choice, or a constraint the code can't show (a platform limit, an outside API's behaviour, a security or privacy rule, a trade-off between real alternatives), where losing it would let someone "fix" something deliberate and break it. Be strict: most comments are not Decision Records.

Write one JSON line per comment to the report file you were given, in the same order as the input:

```json
{"file": "...", "start": 12, "category": "Tautology|Stale|Excuse|Decision Record", "reason": "one sentence"}
```

Add these fields when they apply:

- Stale: `"stale": "what the comment claims vs what the code does"`.
- Excuse: `"hack": "what the shortcut is"`, `"fix": "what a proper fix would be"`.
- Decision Record: `"decision": "the decision and its reason, in one or two sentences, in your own words"`, `"area": "a short name for the part of the system it governs, e.g. PDF import, AI budget, job sync"`.

Done when the report has exactly one line for every input line. Finish by replying with the counts per category and the path of the report.
