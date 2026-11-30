# Suggestion-choice logging: draft privacy text

Status: DRAFT for owner approval. Logging stays off until the owner approves this text and sets
`TUTOR_PREF_LOGGING=on` on the server. Until then the app keeps no choice rows at all, whatever a student answers.

## Draft privacy-policy paragraph

When you pick one of the example bullets the Resume Tutor shows, you may be asked whether we can keep an
anonymized record of that choice. If you say yes, we store the example bullets you were shown, which one
you picked, and a few general details about your experience (the kind of experience, a broad job-field category
such as "software" or "design", and up to five general skill words such as "python"). We remove names of
companies, schools and people, email addresses, web links, and numbers from the bullets before we store them.
The record is not linked to your account. We use these records only to see which kinds of suggestions people find
useful and to improve the tutor. We keep each record for 18 months and then delete it. You can say no, and you can
change your answer at any time in About Me, where the checkbox "Help improve Jawb by sharing which suggestions you pick" turns it off. Saying
no has no effect on the rest of the app.

## Plain-English summary

**Stored, when you have said yes:**

- The two to four example bullets the tutor showed you (scrubbed, see below).
- Which example you picked (its position in that list).
- Coarse context: the kind of experience (work, project, leadership, education, other), a job-field category
  (software, data, design, product, research, business, or other), and up to five generic skill words.
- A timestamp of the pick.

**Never stored:**

- Your name, email, user id, or anything that identifies your account. The table has no user column.
- Your facts, your resume, your master document, or the text you typed to the tutor.
- Company, school, product or place names, including any that appear in your resume or memory (these are replaced
  with `<name>`).
- Numbers (replaced with `#`), email addresses (`<email>`), web links (`<url>`) and @handles (`<handle>`).
- Anything for a student who has not said yes, or any choice when the owner has not turned logging on.

**How scrubbing works:** the server scrubs each bullet itself, using the names in your own memory and resume. It
does not trust the app to do this. Scrubbing is a heuristic: it can miss an unusual name, and it sometimes removes
ordinary capitalised words. Both errors favour privacy.

**Retention:** 18 months from the time of the pick. Rows older than that are deleted (a scheduled deletion to be
set up with the migration owner before logging is turned on).

**Opting out:** answer "No thanks" to the card, or untick the checkbox in About Me. Unticking it stops new rows
straight away. Rows already stored cannot be traced back to you (they have no user column), so they are not
linked to your account and cannot be deleted on request by you; they are removed by the 18-month rule.

**Who can read them:** only the people who run the server, through the database's service role. Students and
the app cannot read the table.

## Before turning logging on

1. The owner approves the wording above (or a revised version) and updates the in-app privacy page to match.
2. The owner runs migration `0013_tutor_v2.sql` in Supabase (it creates the table with no client access).
3. The owner sets `TUTOR_PREF_LOGGING=on` in the server environment and redeploys.
4. The 18-month deletion job is scheduled, or the owner accepts manual deletion until it is.
