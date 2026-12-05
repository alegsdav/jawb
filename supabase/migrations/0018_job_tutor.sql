-- 0018: Job-scoped tutor threads. Adds tutor_messages.job_id: null is the master thread (every row written before this
-- migration), a job's id is that job's thread. Adds an index for the per-thread history and replaces the chat policy so
-- a job-thread row must point at one of the student's own jobs. Safe to re-run.
--
-- REQUIRED: run before deploying. The master tutor filters on tutor_messages.job_id, so without this file the tutor can't load its conversation.

alter table public.tutor_messages add column if not exists job_id uuid references public.jobs(id) on delete cascade;
create index if not exists tutor_messages_user_job_idx on public.tutor_messages(user_id, job_id, created_at desc);

drop policy if exists "own tutor messages" on public.tutor_messages;
create policy "own tutor messages" on public.tutor_messages for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and (job_id is null or exists (select 1 from public.jobs j where j.id = job_id and j.user_id = (select auth.uid()))));
