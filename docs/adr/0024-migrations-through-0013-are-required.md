# Migrations through 0013 are required

The app used to keep a second code path for a database that hadn't run migrations 0009, 0010, 0012 or 0013: pins on the device, a `finish_ai_call` retry without `p_cached`, a facts read without the tutor columns, and tutor calls counted in the light bucket. Production has run all four, so those paths were dead code that tests rarely exercised.

They are gone. A database without one of these migrations now fails where it needs it: tutor calls answer 503, usage rows stay pending, and facts can't be read. Run every file in `supabase/migrations/` on any database the app uses, including a Preview or local one.

Bringing back a fallback for one of these migrations brings back a code path that production never runs. A new migration that the app can't do without should say so in the README's migration table, rather than ship with a fallback that is kept for good.
