-- 0012: Resume Tutor v1 memory. Experiences (the student's history, on the one-pager or not), bullets saved
-- "for later", the tutor's profile, and the tutor's chat messages. Facts gain the experience they belong to,
-- an embedding (for de-duplication) and the chat message they came from. Safe to re-run.
--
-- Only the student's own rows are visible (RLS, same policy as the facts table). Embeddings are halfvec(768)
-- with HNSW indexes (halfvec_cosine_ops); they are used for fact de-duplication only in v1.

-- Supabase convention: extensions live in the extensions schema (on the default search_path). Needs pgvector >= 0.7
-- for halfvec + HNSW.
create extension if not exists vector with schema extensions;

-- Experiences: one row per thing on the resume or one the student told the tutor about. entry_id is the id of
-- the entry on the master document; null means "not on resume".
create table if not exists public.experiences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  kind text not null check (kind in ('work', 'project', 'leadership', 'education', 'other')),
  title text not null,
  org text,
  dates text,
  location text,
  entry_id text,
  embedding halfvec(768),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists experiences_entry_uniq on public.experiences(user_id, entry_id)
  where entry_id is not null;
create index if not exists experiences_user_idx on public.experiences(user_id);
create index if not exists experiences_embedding_idx on public.experiences using hnsw (embedding halfvec_cosine_ops);

alter table public.experiences enable row level security;
drop policy if exists "own experiences" on public.experiences;
create policy "own experiences" on public.experiences for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop trigger if exists experiences_touch on public.experiences;
create trigger experiences_touch before update on public.experiences
  for each row execute function public.touch_updated_at();

-- Bullets the student explicitly saved "for later" under an experience. Never filled in automatically.
create table if not exists public.experience_bullets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  experience_id uuid not null references public.experiences(id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists experience_bullets_experience_idx on public.experience_bullets(experience_id);
create index if not exists experience_bullets_user_idx on public.experience_bullets(user_id);

alter table public.experience_bullets enable row level security;
drop policy if exists "own experience bullets" on public.experience_bullets;
create policy "own experience bullets" on public.experience_bullets for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- The tutor's profile: one row per student. settings: { brutal?, nudges? }. priorities: the silent first-run
-- review (TutorPriorities). day_summary is a rolling summary of today's thread.
create table if not exists public.tutor_profile (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  summary text not null default '',
  goals jsonb not null default '[]',
  avoid jsonb not null default '[]',
  skills jsonb not null default '[]',
  settings jsonb not null default '{}',
  priorities jsonb not null default '{}',
  day_summary text not null default '',
  day_summary_at date,
  data_consent boolean not null default false,
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tutor_profile enable row level security;
drop policy if exists "own tutor profile" on public.tutor_profile;
create policy "own tutor profile" on public.tutor_profile for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop trigger if exists tutor_profile_touch on public.tutor_profile;
create trigger tutor_profile_touch before update on public.tutor_profile
  for each row execute function public.touch_updated_at();

-- The chat, one continuous thread per student. actions: the validated actions emitted on an assistant turn.
create table if not exists public.tutor_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 20000),
  actions jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index if not exists tutor_messages_user_idx on public.tutor_messages(user_id, created_at desc);

alter table public.tutor_messages enable row level security;
drop policy if exists "own tutor messages" on public.tutor_messages;
create policy "own tutor messages" on public.tutor_messages for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Facts: link to an experience, an embedding, the user message a tutor fact came from, and the 'tutor' source.
alter table public.facts
  add column if not exists experience_id uuid references public.experiences(id) on delete set null,
  add column if not exists embedding halfvec(768),
  add column if not exists message_id uuid references public.tutor_messages(id) on delete set null;

-- The source check from 0005 is unnamed there, so Postgres called it facts_source_check. Drop it by that name
-- (if it exists) and recreate it with 'tutor' added.
alter table public.facts drop constraint if exists facts_source_check;
alter table public.facts add constraint facts_source_check
  check (source in ('resume', 'builder', 'answer', 'coaching', 'manual', 'extracted', 'legacy', 'tutor'));

create index if not exists facts_experience_idx on public.facts(experience_id) where experience_id is not null;
create index if not exists facts_embedding_idx on public.facts using hnsw (embedding halfvec_cosine_ops);
