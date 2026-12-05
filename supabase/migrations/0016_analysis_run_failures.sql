-- Records a failed job analysis in analysis_runs instead of deleting its row, so other tabs and devices waiting on that run show the error instead of each starting a paid retry. Safe to re-run.
--
-- A failed row keeps the job claimed for 3 minutes after the failure. Only a run the student starts by hand (p_retry) takes it over before then; the automatic first analysis and a waiting device don't.
-- Without this file, the page can't record a failure, so a failed run frees the claim and every waiting device starts its own analysis, as before.

alter table public.analysis_runs add column if not exists failed_at timestamptz;
alter table public.analysis_runs add column if not exists error text;

drop function if exists public.claim_analysis_run(uuid, uuid, bigint);

-- Claims the job's analysis for this caller and returns the new run's token ({run_id}).
-- When another run holds the claim, returns {age_ms} for a running one, or {failed: true, error, age_ms} for one that failed, with age_ms counted from the failure.
-- A running claim older than p_max_ms, a failure older than p_max_ms, any failure when p_retry is true, or the caller's own previous run (p_prev) can be taken over.
-- p_retry defaults to true, so a caller that doesn't pass it keeps the behaviour from 0014.
create or replace function public.claim_analysis_run(p_job uuid, p_prev uuid, p_max_ms bigint, p_retry boolean default true)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_claimed uuid;
  v_row public.analysis_runs%rowtype;
begin
  insert into public.analysis_runs as r (job_id, run_id, started_at) values (p_job, gen_random_uuid(), now())
  on conflict (job_id) do update set run_id = excluded.run_id, started_at = excluded.started_at, failed_at = null, error = null
    where (r.failed_at is null and r.started_at <= now() - p_max_ms * interval '1 millisecond')
       or (r.failed_at is not null and (p_retry or r.failed_at <= now() - p_max_ms * interval '1 millisecond'))
       or (p_prev is not null and r.run_id = p_prev)
  returning r.run_id into v_claimed;
  if v_claimed is not null then
    return jsonb_build_object('run_id', v_claimed);
  end if;
  select * into v_row from public.analysis_runs a where a.job_id = p_job;
  if v_row.failed_at is not null then
    return jsonb_build_object(
      'failed', true,
      'error', v_row.error,
      'age_ms', (extract(epoch from (now() - v_row.failed_at)) * 1000)::bigint
    );
  end if;
  return jsonb_build_object('age_ms', (extract(epoch from (now() - v_row.started_at)) * 1000)::bigint);
end;
$$;

-- Marks the run with this token as failed, with the message the student saw. Only the caller holding the token can fail it.
create or replace function public.fail_analysis_run(p_job uuid, p_run uuid, p_error text) returns void
language sql security invoker set search_path = '' as $$
  update public.analysis_runs set failed_at = now(), error = left(p_error, 300)
  where job_id = p_job and run_id = p_run;
$$;

-- The state of the job's analysis claim: null when none is recorded, {age_ms} while running, or {failed: true, error, age_ms} after a failure, with age_ms counted from the failure.
create or replace function public.analysis_run_status(p_job uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select case
    when failed_at is not null then jsonb_build_object(
      'failed', true,
      'error', error,
      'age_ms', (extract(epoch from (now() - failed_at)) * 1000)::bigint
    )
    else jsonb_build_object('age_ms', (extract(epoch from (now() - started_at)) * 1000)::bigint)
  end
  from public.analysis_runs
  where job_id = p_job;
$$;

-- Kept for pages loaded before this migration: a failed run reads as no run, as it did when failures deleted the row.
create or replace function public.analysis_run_age_ms(p_job uuid) returns bigint
language sql stable security invoker set search_path = '' as $$
  select (extract(epoch from (now() - started_at)) * 1000)::bigint
  from public.analysis_runs
  where job_id = p_job and failed_at is null;
$$;

revoke execute on function public.claim_analysis_run(uuid, uuid, bigint, boolean) from public, anon;
revoke execute on function public.fail_analysis_run(uuid, uuid, text) from public, anon;
revoke execute on function public.analysis_run_status(uuid) from public, anon;
grant execute on function public.claim_analysis_run(uuid, uuid, bigint, boolean) to authenticated;
grant execute on function public.fail_analysis_run(uuid, uuid, text) to authenticated;
grant execute on function public.analysis_run_status(uuid) to authenticated;
