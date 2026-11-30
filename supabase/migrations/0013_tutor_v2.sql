-- 0013: Resume Tutor v2 contracts. Nudge state, a separate AI usage bucket for the tutor (per hour and per day,
-- with per-user overrides), and the anonymous suggestion-choice log. Safe to re-run. Run after 0004, 0008 and 0012.

-- ---------- nudge state ----------

-- Per-student nudge bookkeeping: when the tutor last nudged, and the text hash of each bullet it last checked.
alter table public.tutor_profile
  add column if not exists nudge_state jsonb not null default '{}';

-- ---------- per-user tutor limits (null = the config default) ----------

alter table public.ai_quotas add column if not exists tutor_hour_limit int;
alter table public.ai_quotas add column if not exists tutor_day_limit int;
alter table public.ai_quotas drop constraint if exists ai_quotas_tutor_hour_limit_check;
alter table public.ai_quotas add constraint ai_quotas_tutor_hour_limit_check
  check (tutor_hour_limit is null or tutor_hour_limit >= 0);
alter table public.ai_quotas drop constraint if exists ai_quotas_tutor_day_limit_check;
alter table public.ai_quotas add constraint ai_quotas_tutor_day_limit_check
  check (tutor_day_limit is null or tutor_day_limit >= 0);

-- ---------- ai_usage: the 'tutor' weight ----------

-- The weight check from 0004 is unnamed there, so Postgres called it ai_usage_weight_check. Recreate it with 'tutor'.
alter table public.ai_usage drop constraint if exists ai_usage_weight_check;
alter table public.ai_usage add constraint ai_usage_weight_check
  check (weight in ('heavy', 'light', 'tutor'));

-- ---------- reserve_tutor_call ----------

-- Reserve one tutor message for the signed-in user. Counts their 'tutor' rows that are pending or ok in the last
-- hour and the last 24 hours, and inserts a pending row only if both are under their limit. The user's own
-- tutor_hour_limit / tutor_day_limit (ai_quotas) take precedence over the limits passed in. A per-user, per-weight
-- advisory lock makes parallel requests take turns (same as reserve_ai_call). Returns the new ai_usage id, or
-- null when a limit is reached or nobody is signed in. Only ever touches the caller's own rows.
create or replace function public.reserve_tutor_call(p_action text, p_hour_limit int, p_day_limit int)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hour_override int;
  v_day_override int;
  v_hour_used int;
  v_day_used int;
  v_id uuid;
begin
  if v_uid is null or p_hour_limit is null or p_day_limit is null or p_hour_limit < 0 or p_day_limit < 0 then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_usage:' || v_uid::text || ':tutor', 0));

  select q.tutor_hour_limit, q.tutor_day_limit into v_hour_override, v_day_override
    from public.ai_quotas q
   where q.user_id = v_uid;
  p_hour_limit := coalesce(v_hour_override, p_hour_limit);
  p_day_limit := coalesce(v_day_override, p_day_limit);

  select count(*) filter (where created_at > now() - interval '1 hour'), count(*)
    into v_hour_used, v_day_used
    from public.ai_usage
   where user_id = v_uid
     and weight = 'tutor'
     and status in ('pending', 'ok')
     and created_at > now() - interval '1 day';

  if v_hour_used >= p_hour_limit or v_day_used >= p_day_limit then
    return null;
  end if;

  insert into public.ai_usage (user_id, action, weight, status)
  values (v_uid, left(coalesce(p_action, ''), 64), 'tutor', 'pending')
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.reserve_tutor_call(text, int, int) from public, anon;
grant execute on function public.reserve_tutor_call(text, int, int) to authenticated;

-- ---------- suggestion_choices: anonymous, insert-only ----------

-- One row per pick the student opted in to share: the examples shown, which one they picked (index into shown),
-- and coarse context. Deliberately has NO user_id, so a row can't be tied to a student. Clients can insert only:
-- there is no select, update or delete policy, and no select grant, so nothing a client can run reads these rows.
-- Read them with the service role.
create table if not exists public.suggestion_choices (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  shown jsonb not null check (jsonb_typeof(shown) = 'array'),
  picked int not null check (picked >= 0),
  context jsonb not null default '{}'
);

alter table public.suggestion_choices enable row level security;

drop policy if exists "insert suggestion choices" on public.suggestion_choices;
create policy "insert suggestion choices" on public.suggestion_choices for insert to authenticated
  with check (true);
-- Drop any select/update/delete policy an earlier draft may have left behind.
drop policy if exists "read suggestion choices" on public.suggestion_choices;
drop policy if exists "update suggestion choices" on public.suggestion_choices;
drop policy if exists "delete suggestion choices" on public.suggestion_choices;

revoke all on public.suggestion_choices from public, anon, authenticated;
grant insert on public.suggestion_choices to authenticated;
