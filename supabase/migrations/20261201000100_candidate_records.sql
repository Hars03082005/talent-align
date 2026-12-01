create table public.candidate_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  education text,
  degree_stream text,
  experience_band text,
  preferred_work_style text,
  level text not null,
  mode text not null,
  target text not null,
  interests text[] not null default '{}'
);

create table public.candidate_skills (
  user_id uuid not null references public.candidate_profiles(user_id) on delete cascade,
  position integer not null check (position >= 0),
  skill text not null check (length(skill) between 1 and 200),
  primary key (user_id, position)
);

create table public.candidate_assessment_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  attempt_key text not null check (length(attempt_key) between 1 and 100),
  completed_at timestamptz,
  recorded_at timestamptz not null default now(),
  vector numeric[] not null check (
    array_ndims(vector) = 1 and cardinality(vector) = 4 and array_position(vector, null) is null
    and 0 <= all(vector) and vector[1] + vector[2] + vector[3] + vector[4] between 0.000001 and 30
  ),
  interests text[] not null check (cardinality(interests) <= 5),
  work_styles text[] not null check (cardinality(work_styles) <= 3),
  primary key (user_id, attempt_key),
  unique nulls not distinct (user_id, completed_at, vector, interests, work_styles)
);

create index candidate_assessment_latest
  on public.candidate_assessment_attempts (user_id, completed_at desc nulls last, recorded_at asc, attempt_key);

create table public.candidate_saved_jobs (
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id text not null check (length(job_id) between 1 and 300),
  job jsonb not null check (jsonb_typeof(job) = 'object' and job ->> 'id' is not null and job ->> 'id' = job_id),
  application_status text not null check (application_status in ('Saved', 'Applied', 'Interview')),
  primary key (user_id, job_id)
);

create table public.candidate_roadmap_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  progress_key text not null check (length(progress_key) between 1 and 500),
  primary key (user_id, progress_key)
);

create table public.candidate_workspace_revisions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision between 1 and 9007199254740991),
  -- Keeps retry comparison small and independent of how the state is normalized.
  request_hash text not null
);

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'candidate_profiles', 'candidate_skills', 'candidate_assessment_attempts',
    'candidate_saved_jobs', 'candidate_roadmap_progress', 'candidate_workspace_revisions'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on table public.%I from public, anon, authenticated', tbl);
    if tbl = 'candidate_assessment_attempts' then
      execute format('grant select, insert on table public.%I to authenticated', tbl);
    else
      execute format('grant select, insert, update, delete on table public.%I to authenticated', tbl);
    end if;
    execute format('create policy candidate_owner on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', tbl);
  end loop;
end;
$$;
