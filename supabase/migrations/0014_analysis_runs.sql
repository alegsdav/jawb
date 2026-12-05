-- Records that a job analysis is running, so another tab or device waits for it instead of starting a second, paid run. Safe to re-run, but run 0016 again afterwards: 0016 replaces claim_analysis_run and analysis_run_age_ms.
--
-- Without this file, the job page can't see a run started on another device or in a private window, and may start a second paid analysis, as it did before.
--
-- One row per job with an analysis running. Kept out of public.jobs on purpose: the jobs_touch trigger bumps jobs.updated_at on every update, and the app uses updated_at to detect edits from another device.
-- started_at comes from the database clock, so a device with a wrong clock can't misjudge how old a run is. The app ignores a run older than 3 minutes, so a mark left by a closed tab expires. Deleting a job deletes its row.
-- run_id is a token per claim. Each caller gets its own token, and only the caller holding the matching token can finish that run.

create table if not exists public.analysis_runs (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  started_at timestamptz not null default now(),
  run_id uuid not null default gen_random_uuid()
);
alter table public.analysis_runs add column if not exists run_id uuid not null default gen_random_uuid();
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

drop function if exists public.mark_analysis_running(uuid, boolean);

-- Claims the job's analysis for this caller and returns the new run's token ({run_id}), or {age_ms} when another run holds it.
-- The claim is atomic: one caller wins, even when two devices claim at the same moment. A run older than p_max_ms, or the caller's own previous run (p_prev), can be taken over.
-- Runs as the caller, so the policy above applies.
create or replace function public.claim_analysis_run(p_job uuid, p_prev uuid, p_max_ms bigint) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_claimed uuid;
  v_age bigint;
begin
  insert into public.analysis_runs as r (job_id, run_id, started_at) values (p_job, gen_random_uuid(), now())
  on conflict (job_id) do update set run_id = excluded.run_id, started_at = excluded.started_at
    where r.started_at <= now() - p_max_ms * interval '1 millisecond'
       or (p_prev is not null and r.run_id = p_prev)
  returning r.run_id into v_claimed;
  if v_claimed is not null then
    return jsonb_build_object('run_id', v_claimed);
  end if;
  select (extract(epoch from (now() - a.started_at)) * 1000)::bigint into v_age
  from public.analysis_runs a where a.job_id = p_job;
  return jsonb_build_object('age_ms', v_age);
end;
$$;

-- Finishes the run with this token. Deletes only the caller's own run: a newer claim, or a run another device started, has a different token and is left alone.
create or replace function public.finish_analysis_run(p_job uuid, p_run uuid) returns void
language sql security invoker set search_path = '' as $$
  delete from public.analysis_runs where job_id = p_job and run_id = p_run;
$$;

-- How long ago the job's analysis started, in milliseconds (database clock), or null when no run is recorded.
create or replace function public.analysis_run_age_ms(p_job uuid) returns bigint
language sql stable security invoker set search_path = '' as $$
  select (extract(epoch from (now() - started_at)) * 1000)::bigint
  from public.analysis_runs
  where job_id = p_job;
$$;

revoke execute on function public.claim_analysis_run(uuid, uuid, bigint) from public, anon;
revoke execute on function public.finish_analysis_run(uuid, uuid) from public, anon;
revoke execute on function public.analysis_run_age_ms(uuid) from public, anon;
grant execute on function public.claim_analysis_run(uuid, uuid, bigint) to authenticated;
grant execute on function public.finish_analysis_run(uuid, uuid) to authenticated;
grant execute on function public.analysis_run_age_ms(uuid) to authenticated;
