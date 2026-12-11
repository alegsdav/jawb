# Profile lists save against the list they started from

The profile's lists (goals, avoid, skills, priorities.strengths and priorities.gaps) and its settings are each one jsonb value on `tutor_profile`. An edit used to send the whole new value, and the server replaced the stored one. So a tab with an old copy silently undid newer changes, such as a skill the tutor saved from another tab.

Lists now save with compare-and-set. About Me sends `base`, the list it started from, next to the new list. The server refuses with a 409 (`conflict: true`) if the stored list differs from `base`, or if the row changed between its read and its write (`updated_at`). About Me then reloads, re-applies only what the student added and removed (`mergeListEdit` in `src/lib/tutor/listMerge.ts`), and saves once more.

Settings are merged on the server: a PATCH sends only the keys it changes. The tutor's own writes (`addSkill`, `setSettings` in `runtimeStore.ts`) update the row only if `updated_at` is unchanged, and retry up to three times.

Facts, experiences and saved bullets are separate rows edited by id, so they never needed this.

## Consequences

- A client must not send a whole settings object copied from memory. Send only the keys that change.
- A list edit without `base` still replaces the stored list. Only About Me sends one. The tutor's `set_goal` replaces the goals on purpose: the model sends the full list.
- No migration: `tutor_profile.updated_at` and its touch trigger already existed.
