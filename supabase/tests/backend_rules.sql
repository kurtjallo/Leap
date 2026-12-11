-- Proves the daily drop and photo proof against the real database, in the same style as game_rules.sql:
-- everything rolls back because the block ends by raising 'ALL PASS'. Any failed check raises
-- 'FAIL: ...' instead. Run with the Supabase MCP execute_sql tool or `psql -f`.
do $$
declare
  ana  uuid := gen_random_uuid();
  ben  uuid := gen_random_uuid();
  cy   uuid := gen_random_uuid();
  g public.groups;
  pair uuid;
  solo uuid;
  empty uuid;
  bomb uuid;
  mine uuid[];
  pid uuid;
  today date := (now() at time zone 'America/Toronto')::date;
  n int;
  failed boolean;
  ana_a uuid;
  ben_a uuid;
  photo text;
  bad text;
  st text;
  cid uuid;
begin
  insert into auth.users (id, aud, role, raw_user_meta_data)
  values (ana, 'authenticated', 'authenticated', '{"display_name":"Ana"}'),
         (ben, 'authenticated', 'authenticated', '{"display_name":"Ben"}'),
         (cy,  'authenticated', 'authenticated', '{"display_name":"Cy"}');

  -- four groups: a pair, a solo player, a group with no items, and one that will fail
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  g := public.create_group('Pair');
  pair := g.id;
  empty := (public.create_group('Empty')).id;
  insert into public.fear_items (group_id, user_id, title, difficulty) values (pair, ana, 'Go outside', 1);
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  perform public.join_group(g.invite_code);
  insert into public.fear_items (group_id, user_id, title, difficulty) values (pair, ben, 'Bike ride', 2);
  perform set_config('request.jwt.claims', json_build_object('sub', cy, 'role', 'authenticated')::text, true);
  solo := (public.create_group('Solo')).id;
  bomb := (public.create_group('Bomb')).id;
  insert into public.fear_items (group_id, user_id, title, difficulty) values (solo, cy, 'Cold shower', 4), (bomb, cy, 'Sing', 3);
  mine := array[pair, solo, empty, bomb];

  -- the public generator still rejects non-members and still works for members
  failed := false;
  begin perform public.generate_daily_prompt(pair, date '2031-01-01'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'FAIL: non-member generated a prompt'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  pid := public.generate_daily_prompt(pair, date '2031-01-01');
  if (select count(*) from public.assignments where daily_prompt_id = pid) <> 2 then
    raise exception 'FAIL: member generate did not pair the group';
  end if;

  -- a client cannot reach the private engine or write the run log
  failed := false;
  begin perform private.run_daily_prompts(); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'FAIL: client called private.run_daily_prompts'; end if;
  failed := false;
  begin perform private.generate_daily_prompt_for(pair, today); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'FAIL: client called private.generate_daily_prompt_for'; end if;
  failed := false;
  begin insert into public.prompt_runs (group_id, prompt_date, status) values (pair, today, 'ok'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'FAIL: client wrote prompt_runs'; end if;

  -- as cron runs it: the owner role, no JWT. The 'Bomb' group's insert blows up.
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  if has_function_privilege('anon', 'private.run_daily_prompts(date)', 'execute')
     or has_function_privilege('authenticated', 'private.run_daily_prompts(date)', 'execute')
     or has_schema_privilege('authenticated', 'private', 'usage') then
    raise exception 'FAIL: private schema is reachable by API roles';
  end if;
  if auth.uid() is not null then raise exception 'FAIL: test still has a JWT'; end if;
  execute format($f$
    create function public.test_boom() returns trigger language plpgsql as $b$
    begin
      if new.group_id = %L then raise exception 'boom'; end if;
      return new;
    end $b$ $f$, bomb);
  create trigger test_boom before insert on public.daily_prompts for each row execute function public.test_boom();

  perform private.run_daily_prompts();

  if (select count(*) from public.assignments a join public.daily_prompts p on p.id = a.daily_prompt_id
      where p.group_id = pair and p.prompt_date = today) <> 2 then raise exception 'FAIL: pair did not get 2 dares'; end if;
  if not exists (select 1 from public.assignments a join public.daily_prompts p on p.id = a.daily_prompt_id
      where p.group_id = solo and p.prompt_date = today and a.assignee_id = cy and a.picker_id is null) then
    raise exception 'FAIL: solo did not get a universe pick';
  end if;
  if exists (select 1 from public.assignments a join public.daily_prompts p on p.id = a.daily_prompt_id
      where p.group_id = empty and p.prompt_date = today) then raise exception 'FAIL: empty group got dares'; end if;
  if exists (select 1 from public.daily_prompts where group_id = bomb and prompt_date = today) then
    raise exception 'FAIL: failed group kept a partial prompt';
  end if;
  if (select count(*) from public.prompt_runs where group_id in (pair, solo, empty) and prompt_date = today and status = 'ok') <> 3 then
    raise exception 'FAIL: expected one ok row for each healthy group';
  end if;
  if not exists (select 1 from public.prompt_runs where group_id = bomb and prompt_date = today and status = 'error' and error = 'boom') then
    raise exception 'FAIL: failed group not logged as error';
  end if;
  if (select count(*) from public.prompt_runs where group_id = any (mine)) <> 4 then raise exception 'FAIL: expected one run row per group'; end if;

  -- a second run the same day adds no dares
  select count(*) into n from public.assignments where group_id = any (mine);
  perform private.run_daily_prompts();
  if (select count(*) from public.assignments where group_id = any (mine)) <> n then raise exception 'FAIL: second run added dares'; end if;
  if (select count(*) from public.prompt_runs where group_id = any (mine)) <> 8 then raise exception 'FAIL: second run not logged'; end if;

  -- members see their group's run log, outsiders do not
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  if (select count(*) from public.prompt_runs where group_id = pair) <> 2 then raise exception 'FAIL: member cannot read run log'; end if;
  if exists (select 1 from public.prompt_runs where group_id = solo) then raise exception 'FAIL: outsider reads run log'; end if;

  -- photo proof: Ana uploads into her own folder for her own dare
  select a.id into ana_a from public.assignments a join public.daily_prompts p on p.id = a.daily_prompt_id
  where p.group_id = pair and p.prompt_date = today and a.assignee_id = ana;
  select a.id into ben_a from public.assignments a join public.daily_prompts p on p.id = a.daily_prompt_id
  where p.group_id = pair and p.prompt_date = today and a.assignee_id = ben;
  photo := pair || '/' || ana || '/' || ana_a || '.jpg';
  insert into storage.objects (bucket_id, name, owner_id) values ('proof-photos', photo, ana::text);

  -- malformed or foreign paths are denied by policy, never by a cast error
  foreach bad in array array[
    'garbage.jpg',
    pair || '/' || ana || '/not-a-uuid.jpg',
    'x/' || ana || '/' || ana_a || '.jpg',
    pair || '/' || ana || '/' || ana_a || '.gif',
    upper(photo),
    photo || '/extra.jpg',
    pair || '/' || ana || '/' || ben_a || '.jpg'
  ] loop
    st := null;
    begin insert into storage.objects (bucket_id, name, owner_id) values ('proof-photos', bad, ana::text); exception when others then st := sqlstate; end;
    if st is distinct from '42501' then raise exception 'FAIL: upload to % gave %', bad, coalesce(st, 'no error'); end if;
  end loop;

  -- Ben, a member, cannot upload into Ana's folder or for Ana's dare from his own folder
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  foreach bad in array array[pair || '/' || ana || '/' || ana_a || '.png', pair || '/' || ben || '/' || ana_a || '.jpg'] loop
    st := null;
    begin insert into storage.objects (bucket_id, name, owner_id) values ('proof-photos', bad, ben::text); exception when others then st := sqlstate; end;
    if st is distinct from '42501' then raise exception 'FAIL: Ben uploaded to %', bad; end if;
  end loop;

  -- Ben can see Ana's photo but cannot move it
  if not exists (select 1 from storage.objects where bucket_id = 'proof-photos' and name = photo) then raise exception 'FAIL: member cannot read photo'; end if;
  update storage.objects set name = pair || '/' || ben || '/' || ben_a || '.jpg' where bucket_id = 'proof-photos' and name = photo;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: Ben moved Ana''s photo'; end if;

  -- Cy is not in the group and cannot see it
  perform set_config('request.jwt.claims', json_build_object('sub', cy, 'role', 'authenticated')::text, true);
  if exists (select 1 from storage.objects where bucket_id = 'proof-photos' and name = photo) then raise exception 'FAIL: outsider reads photo'; end if;

  -- attaching: only to your own completion, only the uploaded path for that dare
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  st := null;
  begin perform public.attach_proof_photo(ana_a, photo); exception when others then st := sqlstate; end;
  if st is distinct from '42501' then raise exception 'FAIL: attached before completing'; end if;
  cid := public.complete_assignment(ana_a);
  st := null;
  begin perform public.attach_proof_photo(ana_a, pair || '/' || ben || '/' || ana_a || '.jpg'); exception when others then st := sqlstate; end;
  if st is distinct from '22023' then raise exception 'FAIL: attached a path outside her folder'; end if;
  st := null;
  begin perform public.attach_proof_photo(ana_a, pair || '/' || ana || '/' || ana_a || '.png'); exception when others then st := sqlstate; end;
  if st is distinct from 'P0002' then raise exception 'FAIL: attached a photo never uploaded'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  st := null;
  begin perform public.attach_proof_photo(ana_a, photo); exception when others then st := sqlstate; end;
  if st is distinct from '42501' then raise exception 'FAIL: Ben attached to Ana''s completion'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  if public.attach_proof_photo(ana_a, photo) <> cid then raise exception 'FAIL: attach returned the wrong completion'; end if;
  if (select proof_photo_path from public.completions where id = cid) is distinct from photo then raise exception 'FAIL: photo not attached'; end if;

  -- Ana can replace her own photo
  update storage.objects set metadata = '{}' where bucket_id = 'proof-photos' and name = photo;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: uploader cannot replace her photo'; end if;

  raise exception 'ALL PASS';
end;
$$;
