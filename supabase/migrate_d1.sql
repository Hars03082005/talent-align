\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply false
\endif

begin;

create temp table d1_verified_identity (
  source_id text primary key check (length(source_id) > 0),
  target_id uuid not null unique,
  verified_at timestamptz not null check (verified_at <= now()),
  verification_ref text not null check (length(trim(verification_ref)) > 0)
) on commit drop;
create temp table d1_assessment (
  source_id text primary key,
  payload jsonb not null
) on commit drop;
create temp table d1_workspace (
  source_id text primary key,
  payload jsonb not null
) on commit drop;

\copy d1_verified_identity (source_id, target_id, verified_at, verification_ref) from 'd1_verified_identity.csv' with (format csv, header true)
\copy d1_assessment (source_id, payload) from 'd1_assessment.csv' with (format csv, header true)
\copy d1_workspace (source_id, payload) from 'd1_workspace.csv' with (format csv, header true)

do $$
begin
  if exists (
    select source_id from (select source_id from d1_assessment union select source_id from d1_workspace) source_ids
    left join d1_verified_identity using (source_id) where target_id is null
  ) then raise exception 'At least one D1 identity has no verified mapping.'; end if;
  if exists (
    select from d1_verified_identity m left join auth.users u on m.target_id = u.id where u.id is null
  ) then raise exception 'At least one mapped Auth account is missing from the target project.'; end if;
end
$$;

select
  (select count(*) from d1_verified_identity) as verified_accounts,
  (select count(*) from d1_assessment) as source_assessments,
  (select count(*) from d1_workspace) as source_workspaces,
  (select count(*) from d1_workspace w join d1_verified_identity m using (source_id)
    join public.candidate_workspace_revisions r on r.user_id = m.target_id) as existing_workspaces_preserved;

grant select on d1_verified_identity, d1_assessment, d1_workspace to authenticated;
set local role authenticated;

do $$
declare
  item record;
  existing_count integer := 0;
  copied_count integer := 0;
  assessment_count integer := 0;
begin
  for item in
    select m.target_id, a.payload as assessment, w.payload as workspace
    from d1_verified_identity m left join d1_assessment a using (source_id) left join d1_workspace w using (source_id)
    order by m.target_id
  loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', item.target_id, 'role', 'authenticated')::text, true);
    if item.workspace is not null then
      if (public.read_candidate_workspace() ->> 'revision')::bigint = 0 then
        perform public.write_candidate_workspace(item.target_id, 0, item.workspace);
        copied_count := copied_count + 1;
      else
        existing_count := existing_count + 1;
      end if;
    end if;
    if item.assessment is not null then
      perform public.record_candidate_assessment(item.target_id, 'd1:' || md5(item.assessment::text), item.assessment);
      assessment_count := assessment_count + 1;
    end if;
  end loop;
  raise notice 'Workspace rows copied: %, existing workspaces preserved: %, assessment rows checked: %',
    copied_count, existing_count, assessment_count;
end
$$;

\if :apply
  commit;
\else
  rollback;
\endif
