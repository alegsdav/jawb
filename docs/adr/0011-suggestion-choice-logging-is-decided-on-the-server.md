# Suggestion-choice logging is opt-in and decided on the server

The client always sends a student's suggestion picks to `POST /api/tutor/choice`; the route decides whether to keep them. A row is written only when `TUTOR_PREF_LOGGING` is on, the student's `data_consent` is true, and they are under the rate limit. The row is scrubbed of the student's own names and inserted with the service role, since `suggestion_choices` has no client grants. The response is always `{ ok: true }`, so the client never learns whether logging is on.

## Consequences

- The rate limit (`CHOICES_PER_HOUR`) is counted in memory per server instance, so a restart or a second instance starts the count again. That is enough as a spam guard, not as a quota.
- The insert has no `.select()` on purpose: the row is anonymous and nothing needs reading back.
