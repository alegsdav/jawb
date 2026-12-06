# A "Sign in" link does not make a page a login wall

The page reader in `src/lib/fetch-job.ts` (job links and company research) refuses a page it thinks is a login wall and asks the student to paste the text instead. It used to refuse any page with "sign in", "log in to view" or "join now" in its first 600 characters. Most company sites and many job pages have a "Sign in" link in their top menu, so ordinary pages were refused. The pattern also had no word boundaries, so "design in…" counted as "sign in".

So `looksLikeLoginWall` looks for the wall itself, not a menu link (JAWB-78):

- a `<title>` part (split on `|`, ` - ` and similar) that is only "Sign in", "Log in", "Login" or "Sign up", optionally followed by "to …";
- or, in the first 600 characters, "sign in / log in to view, continue, access or your account", "logged in to view, continue or access", or "join now to".

The patterns allow any whitespace between words, because `htmlToText` keeps line breaks and non-breaking spaces.

## Consequences

- Don't widen this back to a bare "sign in". A page with a nav link is readable.
- "Log in to apply" and "log in to see salary" are buttons on readable postings, so they don't count.
- Known login-only sites (`pasteOnlySite`, for example LinkedIn) and near-empty pages (under 300 characters) are refused before this check and are unaffected.
- A login wall worded some other way can get through. Its text then reaches the posting breakdown or the research prompt as data, which is fenced, so the cost is a poor result, not an unsafe one.
