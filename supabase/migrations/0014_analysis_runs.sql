-- Records that a job analysis is running, so another tab or device waits for it instead of starting a second, paid run. Safe to re-run.
--
-- Without this file, the job page can't see a run started on another device or in a private window, and may start a second paid analysis, as it did before.
--
-- One row per job with an analysis running. Kept out of public.jobs on purpose: the jobs_touch trigger bumps jobs.updated_at on every update, and the app uses updated_at to detect edits from another device.
-- started_at comes from the database clock, so a device with a wrong clock can't misjudge how old a run is. The app ignores a run older than 3 minutes, so a mark left by a closed tab expires. Deleting a job deletes its row.

create table if not exists public.analysis_runs (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  started_at timestamptz not null default now()
);
create index if not exists analysis_runs_user_idx on public.analysis_runs(user_id);

alter table public.analysis_runs enable row level security;
drop policy if exists "own analysis runs" on public.analysis_runs;
-- A student reads and writes only their own rows, and only for their own jobs.
create policy "own analysis runs" on public.analysis_runs for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.jobs j where j.id = job_id and j.user_id = (select auth.uid()))
  );

grant select, insert, update, delete on public.analysis_runs to authenticated;

-- Mark the job's analysis as running (p_running = true, restarting the clock) or finished (false).
-- Runs as the caller, so the policy above applies.
create or replace function public.mark_analysis_running(p_job uuid, p_running boolean) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if p_running then
    insert into public.analysis_runs (job_id, started_at) values (p_job, now())
    on conflict (job_id) do update set started_at = excluded.started_at;
  else
    delete from public.analysis_runs where job_id = p_job;
  end if;
end;
$$;

-- How long ago the job's analysis started, in milliseconds (database clock), or null when no run is recorded.
create or replace function public.analysis_run_age_ms(p_job uuid) returns bigint
language sql stable security invoker set search_path = '' as $$
  select (extract(epoch from (now() - started_at)) * 1000)::bigint
  from public.analysis_runs
  where job_id = p_job;
$$;

revoke execute on function public.mark_analysis_running(uuid, boolean) from public, anon;
revoke execute on function public.analysis_run_age_ms(uuid) from public, anon;
grant execute on function public.mark_analysis_running(uuid, boolean) to authenticated;
grant execute on function public.analysis_run_age_ms(uuid) to authenticated;
