# The seed script refuses production

`scripts/seed-preview.ts` resets the test account's jobs, resumes and facts and sets its password. Pointed at production, it would rewrite a real account. So it refuses unless all of these hold:

- `--preview` is passed;
- the target project ref is not `PRODUCTION_PROJECT_REF`, the production Supabase project, which is written into the script;
- the target is not the project in `PRODUCTION_SUPABASE_URL`, when that is set, and that value must be a `https://<ref>.supabase.co` URL.

It also only resets an existing account that it made itself (`app_metadata.seed`) or the default test account, unless `--reset-existing` is passed.

## Consequences

- If production moves to a new Supabase project, update `PRODUCTION_PROJECT_REF` in the same change.
- The ref is not a secret: it is in the public Supabase URL every browser loads.
