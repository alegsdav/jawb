-- 0019: Optional company research on a job (JAWB-48). Adds jobs.research, a jsonb holding the careers or About page
-- link, the pasted page text, the student's notes on people in the role, and the company phrases and values the AI
-- pulled out of them. Additive and safe to re-run.
-- Without it, the research section of the Posting tab can't save and its "Pull out their language" button answers 503
-- with "Run supabase/migrations/0019_job_research.sql first." The rest of the job page keeps working.

alter table public.jobs add column if not exists research jsonb;
