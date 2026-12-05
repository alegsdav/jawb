-- 0015: facts from a shared document (a review, a project summary, a praise email). Adds facts.source_label, the
-- name of the document a fact came from, and the 'material' source. Safe to re-run.
-- REQUIRED: run before deploying. The app selects source_label, so without this file About Me fails to load facts.

alter table public.facts add column if not exists source_label text;

-- The source check from 0012 is named facts_source_check. Drop it and recreate it with 'material' added.
alter table public.facts drop constraint if exists facts_source_check;
alter table public.facts add constraint facts_source_check
  check (source in ('resume', 'builder', 'answer', 'coaching', 'manual', 'extracted', 'legacy', 'tutor', 'material'));
