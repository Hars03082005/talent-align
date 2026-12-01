create function public.read_candidate_workspace()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'account', auth.uid(),
    'revision', coalesce((select revision from public.candidate_workspace_revisions where user_id = auth.uid()), 0),
    'state', jsonb_build_object(
      'profile', (select jsonb_strip_nulls(jsonb_build_object(
        'name', p.name, 'education', p.education, 'degreeStream', p.degree_stream,
        'experienceBand', p.experience_band, 'preferredWorkStyle', p.preferred_work_style,
        'level', p.level, 'mode', p.mode, 'target', p.target, 'interests', p.interests,
        'skills', coalesce((select jsonb_agg(skill order by position) from public.candidate_skills where user_id = p.user_id), '[]')
      )) from public.candidate_profiles p where user_id = auth.uid()),
      'saved', coalesce((select jsonb_agg(jsonb_build_object('job', job, 'status', application_status) order by job_id)
                          from public.candidate_saved_jobs where user_id = auth.uid()), '[]'),
      'progress', coalesce((select jsonb_agg(progress_key order by progress_key)
                             from public.candidate_roadmap_progress where user_id = auth.uid()), '[]')
    )
  );
$$;

create function public.write_candidate_workspace(expected_account uuid, expected_revision bigint, candidate_state jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  current_revision bigint;
  last_hash text;
  incoming_hash text := md5(candidate_state::text);
  profile jsonb := candidate_state -> 'profile';
begin
  if owner_id is null then raise sqlstate '42501' using message = 'Sign in to sync.'; end if;
  if owner_id is distinct from expected_account then raise sqlstate 'PT409' using message = 'The signed-in account changed.'; end if;
  if expected_revision is null or expected_revision < 0 or expected_revision >= 9007199254740991
    or candidate_state is null or pg_column_size(candidate_state) > 524288
    or coalesce(jsonb_typeof(profile), '') not in ('null', 'object')
    or jsonb_typeof(candidate_state -> 'saved') is distinct from 'array'
    or jsonb_typeof(candidate_state -> 'progress') is distinct from 'array' then
    raise sqlstate '22023' using message = 'Invalid candidate workspace.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select revision, request_hash into current_revision, last_hash
    from public.candidate_workspace_revisions where user_id = owner_id;
  current_revision := coalesce(current_revision, 0);
  if current_revision <> expected_revision then
    if current_revision = expected_revision + 1 and last_hash = incoming_hash then
      return public.read_candidate_workspace();
    end if;
    raise sqlstate 'PT409' using message = 'The workspace changed in another session.';
  end if;

  delete from public.candidate_profiles where user_id = owner_id;
  if jsonb_typeof(profile) = 'object' then
    insert into public.candidate_profiles (
      user_id, name, education, degree_stream, experience_band, preferred_work_style, level, mode, target, interests
    ) values (
      owner_id, profile ->> 'name', profile ->> 'education', profile ->> 'degreeStream',
      profile ->> 'experienceBand', profile ->> 'preferredWorkStyle', profile ->> 'level', profile ->> 'mode',
      profile ->> 'target', array(select jsonb_array_elements_text(profile -> 'interests'))
    );
    insert into public.candidate_skills (user_id, position, skill)
      select owner_id, ordinal - 1, skill
      from jsonb_array_elements_text(profile -> 'skills') with ordinality as entry(skill, ordinal);
  end if;

  delete from public.candidate_saved_jobs where user_id = owner_id;
  insert into public.candidate_saved_jobs (user_id, job_id, job, application_status)
    select owner_id, item -> 'job' ->> 'id', item -> 'job', item ->> 'status'
    from jsonb_array_elements(candidate_state -> 'saved') as s(item);
  delete from public.candidate_roadmap_progress where user_id = owner_id;
  insert into public.candidate_roadmap_progress (user_id, progress_key)
    select distinct owner_id, key from jsonb_array_elements_text(candidate_state -> 'progress') as p(key);

  insert into public.candidate_workspace_revisions (user_id, revision, request_hash)
    values (owner_id, expected_revision + 1, incoming_hash)
    on conflict (user_id) do update set revision = excluded.revision, request_hash = excluded.request_hash;
  return public.read_candidate_workspace();
end;
$$;

create function public.read_candidate_assessment()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('account', auth.uid(), 'result', (
    select jsonb_build_object(
      'completedAt', (extract(epoch from completed_at) * 1000)::bigint,
      'vector', vector, 'interests', interests, 'workStyles', work_styles
    )
    from public.candidate_assessment_attempts where user_id = auth.uid()
    order by completed_at desc nulls last, recorded_at asc, attempt_key limit 1
  ));
$$;

create function public.record_candidate_assessment(expected_account uuid, attempt_key text, result jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  completed timestamptz := to_timestamp((result ->> 'completedAt')::double precision / 1000);
begin
  if owner_id is null then raise sqlstate '42501' using message = 'Sign in to save an assessment.'; end if;
  if owner_id is distinct from expected_account then raise sqlstate 'PT409' using message = 'The signed-in account changed.'; end if;
  if result is null or pg_column_size(result) > 4096 or completed > now() + interval '1 minute' then
    raise sqlstate '22023' using message = 'Invalid assessment result.';
  end if;
  insert into public.candidate_assessment_attempts (user_id, attempt_key, completed_at, vector, interests, work_styles)
  values (
    owner_id, record_candidate_assessment.attempt_key, completed,
    array(select item::numeric from jsonb_array_elements_text(result -> 'vector') as v(item)),
    array(select jsonb_array_elements_text(result -> 'interests')),
    array(select jsonb_array_elements_text(result -> 'workStyles'))
  )
  on conflict do nothing;
  return public.read_candidate_assessment();
end;
$$;

revoke all on function public.read_candidate_workspace(), public.write_candidate_workspace(uuid, bigint, jsonb),
  public.read_candidate_assessment(), public.record_candidate_assessment(uuid, text, jsonb) from public, anon;
grant execute on function public.read_candidate_workspace(), public.write_candidate_workspace(uuid, bigint, jsonb),
  public.read_candidate_assessment(), public.record_candidate_assessment(uuid, text, jsonb) to authenticated;
