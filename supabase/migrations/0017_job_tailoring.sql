-- 0017: the job tutor's per-job state (JAWB-32). Adds job_tailoring, one row per job, holding the posting
-- breakdown, the match map and the job thread's rolling summary. Safe to re-run.
-- Without it, the job tutor's prep run answers 503 with "Run supabase/migrations/0017_job_tailoring.sql first."
-- and the rest of the job page keeps working.

create table if not exists public.job_tailoring (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  posting_breakdown jsonb,
  match_map jsonb,
  tutor_summary text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists job_tailoring_user_idx on public.job_tailoring(user_id);

alter table public.job_tailoring enable row level security;
drop policy if exists "own job tailoring" on public.job_tailoring;
create policy "own job tailoring" on public.job_tailoring for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.jobs j where j.id = job_id and j.user_id = (select auth.uid()))
  );

drop trigger if exists job_tailoring_touch on public.job_tailoring;
create trigger job_tailoring_touch before update on public.job_tailoring
  for each row execute function public.touch_updated_at();
