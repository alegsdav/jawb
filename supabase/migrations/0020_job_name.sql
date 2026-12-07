-- 0020: A free-text name for a job (JAWB-87). Adds jobs.name, shown in the top bar and the sidebar in place of the
-- generated "Company – Job title" label. Additive and safe to re-run.
-- Without it, renames don't save and the generated label shows. The rest of the job page keeps working.

alter table public.jobs add column if not exists name text;
