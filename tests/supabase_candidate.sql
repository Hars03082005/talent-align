\set ON_ERROR_STOP on
begin;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001"}', true);

do $$
declare
  alice uuid := auth.uid();
  workspace jsonb := '{
    "profile":{"name":"Fixture","level":"Entry","mode":"Remote","target":"ROLE_1001","skills":["Python"],"interests":[]},
    "saved":[{"job":{"id":"fixture-job"},"status":"Applied"}],
    "progress":["ROLE_1001:phase-1"]
  }';
  first_result jsonb := '{"completedAt":1720000000000,"vector":[4,3,2,1],"interests":[],"workStyles":[]}';
  retake jsonb := '{"completedAt":1720000000100,"vector":[3,4,2,1],"interests":[],"workStyles":[]}';
  response jsonb;
begin
  response := public.write_candidate_workspace(alice, 0, workspace);
  if response ->> 'revision' <> '1' then raise exception 'Initial save failed'; end if;
  if response #>> '{state,profile,skills,0}' <> 'Python'
    or response #>> '{state,saved,0,status}' <> 'Applied'
    or response #>> '{state,progress,0}' <> 'ROLE_1001:phase-1' then
    raise exception 'Persisted fields do not round-trip';
  end if;
  if public.write_candidate_workspace(alice, 0, workspace) is distinct from response then
    raise exception 'Workspace retry changed result';
  end if;
  begin
    perform public.write_candidate_workspace(alice, 0, jsonb_set(workspace, '{progress}', '[]'));
    raise exception 'Stale write accepted';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.write_candidate_workspace(alice, 1, jsonb_set(workspace, '{saved,0,status}', '"invalid"'));
    raise exception 'Invalid status accepted';
  exception when check_violation then null;
  end;
  if public.read_candidate_workspace() is distinct from response then raise exception 'Failed write partially committed'; end if;

  perform public.record_candidate_assessment(alice, 'initial', first_result);
  -- Starting or cancelling a retake issues no write.
  if public.read_candidate_assessment() -> 'result' is distinct from first_result then raise exception 'Prior result changed'; end if;
  perform public.record_candidate_assessment(alice, 'retake', retake);
  perform public.record_candidate_assessment(alice, 'retake', retake);
  perform public.record_candidate_assessment(alice, 'older-import', jsonb_set(first_result, '{completedAt}', 'null'));
  if (select count(*) from public.candidate_assessment_attempts) <> 3
    or public.read_candidate_assessment() -> 'result' is distinct from retake then
    raise exception 'Retry or legacy import changed the completed result';
  end if;
end
$$;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002"}', true);

do $$
declare alice uuid := '00000000-0000-4000-8000-000000000001';
begin
  if exists (select from public.candidate_profiles)
    or exists (select from public.candidate_skills)
    or exists (select from public.candidate_saved_jobs)
    or exists (select from public.candidate_roadmap_progress)
    or exists (select from public.candidate_assessment_attempts)
    or exists (select from public.candidate_workspace_revisions) then
    raise exception 'Other account can read candidate records';
  end if;
  update public.candidate_profiles set name = 'Cross-account update' where user_id = alice;
  if found then raise exception 'Other account can update a candidate profile'; end if;
  begin
    insert into public.candidate_roadmap_progress values (alice, 'illegal-cross-account-key');
    raise exception 'Cross-account direct insert accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.write_candidate_workspace(alice, 1, '{}');
    raise exception 'Account-switch write accepted';
  exception when sqlstate 'PT409' then null;
  end;
end
$$;

select set_config('request.jwt.claims', '{}', true);
do $$
begin
  begin
    perform public.record_candidate_assessment('00000000-0000-4000-8000-000000000001', 'expired', '{}');
    raise exception 'Expired session accepted';
  exception when insufficient_privilege then null;
  end;
end
$$;

set local role anon;
do $$
begin
  if has_function_privilege('public.read_candidate_workspace()', 'execute')
    or has_table_privilege('public.candidate_assessment_attempts', 'select') then
    raise exception 'Anonymous candidate access';
  end if;
end
$$;

rollback;
