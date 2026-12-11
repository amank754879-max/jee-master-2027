-- =============================================================================
-- JEE MASTER 2027 — Supabase PostgreSQL Schema & Row Level Security (v2.0)
-- Run this in Supabase Dashboard -> SQL Editor
-- Security: Frontend uses ONLY the public anon key + user JWT. Never service_role.
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. User Profiles & Settings (FIXED: user_id is Primary Key for multi-user safety)
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  exam_name text not null default 'JEE Main 2027 (Paper 1)',
  target_session text not null default 'Session 2 (April 2027)',
  target_exam_date date not null default '2027-04-02',
  target_exam_shift text not null default 'tbd' check (target_exam_shift in ('shift1','shift2','tbd')),
  exam_date_confirmed boolean not null default false,
  daily_target_hours numeric(4,2) not null default 9.0 check (daily_target_hours between 2 and 12),
  revision_intervals jsonb not null default '[1,3,7,15,30]'::jsonb,
  marking_scheme jsonb not null default '{"correct":4,"incorrect":-1,"unattempted":0,"maxMarks":300}'::jsonb,
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Subjects Reference
create table if not exists public.subjects (
  code text primary key,
  name text not null,
  color_hex text not null,
  unit_count integer not null
);

insert into public.subjects (code, name, color_hex, unit_count) values
  ('PHY', 'Physics', '#38bdf8', 20),
  ('CHM', 'Chemistry', '#10b981', 20),
  ('MAT', 'Mathematics', '#8b5cf6', 14)
on conflict (code) do nothing;

-- 3. Official Chapters Master (54 Units)
create table if not exists public.chapters (
  id text primary key,
  subject text not null check (subject in ('Physics','Chemistry','Mathematics')),
  unit_no integer not null,
  category text not null,
  name text not null,
  topics text not null,
  difficulty_weight integer not null default 2
);

-- 4. Chapter Progress (Per-User, composite PK for on_conflict=user_id,id)
create table if not exists public.chapter_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  subject text not null,
  unit_no integer not null default 0,
  name text not null default '',
  status text not null default 'Not Started' check (status in ('Not Started','Learning','Practicing','Completed')),
  is_difficult boolean not null default false,
  lecture_pct integer not null default 0 check (lecture_pct between 0 and 100),
  notes_done boolean not null default false,
  ncert_pct integer not null default 0 check (ncert_pct between 0 and 100),
  exemplar_pct integer not null default 0 check (exemplar_pct between 0 and 100),
  pyq_pct integer not null default 0 check (pyq_pct between 0 and 100),
  practice_pct integer not null default 0 check (practice_pct between 0 and 100),
  revision_count integer not null default 0,
  test_accuracy integer not null default 0 check (test_accuracy between 0 and 100),
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- 5. Daily Plans (composite PK user_id,date for on_conflict=user_id,date and delete by date)
create table if not exists public.daily_plans (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  tasks jsonb not null default '[]'::jsonb,
  manually_edited boolean not null default false,
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

-- 6. Study Sessions (Focus Timer Logs)
create table if not exists public.study_sessions (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  task_id text not null default '',
  subject text not null,
  chapter_id text not null default '',
  duration_min integer not null check (duration_min > 0),
  mode text not null default 'focus',
  completed_at timestamptz not null default now(),
  client_updated_at timestamptz not null default now()
);

-- 7. Question Attempts
create table if not exists public.question_attempts (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  subject text not null,
  chapter_id text not null default '',
  source text not null,
  attempted integer not null check (attempted > 0),
  correct integer not null check (correct >= 0),
  incorrect integer not null check (incorrect >= 0),
  unattempted integer not null default 0,
  accuracy integer not null check (accuracy between 0 and 100),
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 8. Mistakes Book
create table if not exists public.mistakes (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  ref text not null,
  subject text not null,
  chapter_id text not null default '',
  category text not null,
  explanation text not null,
  approach text not null,
  reattempt_date date,
  result text not null default 'Pending' check (result in ('Pending','Solved Correctly','Still Needs Work')),
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 9. Revision Tasks
create table if not exists public.revision_tasks (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  chapter_id text not null,
  subject text not null,
  stage_index integer not null default 0,
  interval_days integer not null default 1,
  due_date date not null,
  status text not null default 'Scheduled' check (status in ('Scheduled','Completed')),
  completed_date date,
  notes text not null default '',
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 10. Mock Tests
create table if not exists public.mock_tests (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  date date not null,
  total_score integer not null,
  physics_score integer not null,
  chemistry_score integer not null,
  math_score integer not null,
  attempted integer not null default 0,
  correct integer not null default 0,
  incorrect integer not null default 0,
  unattempted integer not null default 0,
  accuracy integer not null default 0,
  time_taken_min integer not null default 180,
  max_marks integer not null default 300,
  client_updated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 11. Subject-Wise Mock Scores View
create or replace view public.subject_mock_scores as
select id as mock_test_id, user_id, date, 'Physics' as subject, physics_score as score from public.mock_tests
union all
select id as mock_test_id, user_id, date, 'Chemistry' as subject, chemistry_score as score from public.mock_tests
union all
select id as mock_test_id, user_id, date, 'Mathematics' as subject, math_score as score from public.mock_tests;

-- 12. Sync Metadata
create table if not exists public.sync_metadata (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_synced_at timestamptz not null default now(),
  device_label text
);

-- Helpful query indexes
create index if not exists idx_attempts_user_date on public.question_attempts(user_id, date desc);
create index if not exists idx_mistakes_user_chapter on public.mistakes(user_id, chapter_id);
create index if not exists idx_revisions_user_due on public.revision_tasks(user_id, due_date);
create index if not exists idx_mocks_user_date on public.mock_tests(user_id, date);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES — Strict Per-User Isolation
-- =============================================================================
alter table public.user_profiles enable row level security;
alter table public.chapter_progress enable row level security;
alter table public.daily_plans enable row level security;
alter table public.study_sessions enable row level security;
alter table public.question_attempts enable row level security;
alter table public.mistakes enable row level security;
alter table public.revision_tasks enable row level security;
alter table public.mock_tests enable row level security;
alter table public.sync_metadata enable row level security;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'user_profiles','chapter_progress','daily_plans','study_sessions',
    'question_attempts','mistakes','revision_tasks','mock_tests','sync_metadata'
  ]
  loop
    execute format('drop policy if exists "Users manage own %1$s" on public.%1$s;', tbl);
    execute format(
      'create policy "Users manage own %1$s" on public.%1$s for all using (auth.uid() = user_id) with check (auth.uid() = user_id);',
      tbl
    );
  end loop;
end $$;
