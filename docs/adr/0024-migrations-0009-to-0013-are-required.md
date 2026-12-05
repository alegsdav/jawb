# Migrations 0009, 0010, 0012, 0013 and 0015 are required

The app used to keep a second code path for a database that hadn't run migrations 0009, 0010, 0012 or 0013: pins on the device, a `finish_ai_call` retry without `p_cached`, a facts read without the tutor columns, and tutor calls counted in the light bucket. Production has run all four, so those paths were dead code that tests rarely exercised.

They are gone. A database without one of these migrations now fails where it needs it: tutor calls answer 503, usage rows stay pending, and facts can't be read. Migration 0015 (`facts.source_label`) is required for the same reason: About Me selects the column. Run these on any database the app uses, including a Preview or local one.

Bringing back a fallback for one of these migrations brings back a code path that production never runs. A new migration can still ship with a fallback so the deploy works before it runs (the README's Migrations guardrail), but once it has run in production, remove the fallback and mark the migration required in the README's table.
