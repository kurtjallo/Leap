-- Proves the game rules against the real database. Everything rolls back: the block ends by
-- raising 'ALL PASS', so no test data is left behind. Any failed check raises 'FAIL: ...' instead.
-- Run with the Supabase MCP execute_sql tool or `psql -f`.
do $$
declare
  kurt uuid := gen_random_uuid();
  kav  uuid := gen_random_uuid();
  maya uuid := gen_random_uuid();
  zed  uuid := gen_random_uuid();
  g public.groups;
  gid uuid;
  solo uuid;
  pid uuid;
  pid2 uuid;
  kurt_assignment uuid;
  cid uuid;
  cid2 uuid;
  n int;
  failed boolean;
  d int;
begin
  -- as postgres: four signups; the trigger must create profiles from metadata
  insert into auth.users (id, aud, role, raw_user_meta_data)
  values (kurt, 'authenticated', 'authenticated', '{"display_name":"Kurt"}'),
         (kav,  'authenticated', 'authenticated', '{"display_name":"Kav"}'),
         (maya, 'authenticated', 'authenticated', '{"display_name":"Maya"}'),
         (zed,  'authenticated', 'authenticated', '{}');
  if (select display_name from public.profiles where id = kurt) <> 'Kurt' then raise exception 'FAIL: profile trigger name'; end if;
  if (select display_name from public.profiles where id = zed) <> 'Player' then raise exception 'FAIL: profile trigger default'; end if;

  -- Kurt creates the group
  perform set_config('request.jwt.claims', json_build_object('sub', kurt, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  g := public.create_group('Grindset');
  gid := g.id;
  if g.invite_code !~ '^[A-HJ-NP-Z2-9]{6}$' then raise exception 'FAIL: invite code shape %', g.invite_code; end if;
  insert into public.fear_items (group_id, user_id, title, difficulty)
  values (gid, kurt, 'Go outside', 1), (gid, kurt, 'Solve one LeetCode', 3), (gid, kurt, 'Read one page', 1);

  -- Kav joins with a lowercase, padded code
  perform set_config('request.jwt.claims', json_build_object('sub', kav, 'role', 'authenticated')::text, true);
  if public.join_group('  ' || lower(g.invite_code) || ' ') <> gid then raise exception 'FAIL: join_group'; end if;
  if public.join_group(g.invite_code) <> gid then raise exception 'FAIL: join_group not idempotent'; end if;
  insert into public.fear_items (group_id, user_id, title, difficulty)
  values (gid, kav, 'Bike ride', 2), (gid, kav, 'Study 30 min', 2), (gid, kav, 'Touch grass', 1);

  -- Kav cannot write to Kurt's list
  failed := false;
  begin
    insert into public.fear_items (group_id, user_id, title, difficulty) values (gid, kurt, 'Planted', 5);
  exception when others then failed := true;
  end;
  if not failed then raise exception 'FAIL: wrote an item into someone else''s list'; end if;
  update public.fear_items set title = 'hacked' where user_id = kurt;
  if exists (select 1 from public.fear_items where title = 'hacked') then raise exception 'FAIL: edited someone else''s item'; end if;

  -- a bad invite code is rejected
  failed := false;
  begin perform public.join_group('NOPE00'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: bad invite code accepted'; end if;

  -- Maya joins with no items yet
  perform set_config('request.jwt.claims', json_build_object('sub', maya, 'role', 'authenticated')::text, true);
  perform public.join_group(g.invite_code);

  -- Zed is not in the group: sees nothing, cannot generate
  perform set_config('request.jwt.claims', json_build_object('sub', zed, 'role', 'authenticated')::text, true);
  if exists (select 1 from public.groups where id = gid) then raise exception 'FAIL: outsider reads group'; end if;
  if exists (select 1 from public.fear_items where group_id = gid) then raise exception 'FAIL: outsider reads items'; end if;
  failed := false;
  begin perform public.generate_daily_prompt(gid, date '2026-12-10'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: outsider generated a prompt'; end if;

  -- Kurt generates today's dares: Kurt and Kav have items, Maya does not -> 2 assignments, picking each other
  perform set_config('request.jwt.claims', json_build_object('sub', kurt, 'role', 'authenticated')::text, true);
  pid := public.generate_daily_prompt(gid, date '2026-12-10');
  select count(*) into n from public.assignments where daily_prompt_id = pid;
  if n <> 2 then raise exception 'FAIL: expected 2 assignments, got %', n; end if;
  if exists (select 1 from public.assignments where daily_prompt_id = pid and picker_id = assignee_id) then raise exception 'FAIL: self pick'; end if;
  if not exists (select 1 from public.assignments where daily_prompt_id = pid and assignee_id = kurt and picker_id = kav) then raise exception 'FAIL: Kav should pick for Kurt'; end if;
  if exists (
    select 1 from public.assignments a join public.fear_items f on f.id = a.fear_item_id
    where a.daily_prompt_id = pid and f.user_id <> a.assignee_id
  ) then raise exception 'FAIL: assigned an item from the wrong list'; end if;

  -- second click is a no-op returning the same prompt
  pid2 := public.generate_daily_prompt(gid, date '2026-12-10');
  if pid2 <> pid then raise exception 'FAIL: generate not idempotent'; end if;
  select count(*) into n from public.assignments where daily_prompt_id = pid;
  if n <> 2 then raise exception 'FAIL: second generate changed assignments'; end if;

  -- a hacked client cannot insert or rewrite assignments
  select id into kurt_assignment from public.assignments where daily_prompt_id = pid and assignee_id = kurt;
  failed := false;
  begin
    insert into public.assignments (daily_prompt_id, group_id, picker_id, assignee_id, fear_item_id)
    select pid, gid, kurt, kurt, f.id from public.fear_items f where f.user_id = kurt limit 1;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'FAIL: client inserted an assignment'; end if;
  update public.assignments set status = 'completed', completed_at = now() where id = kurt_assignment;
  if (select status from public.assignments where id = kurt_assignment) <> 'pending' then raise exception 'FAIL: client updated assignment directly'; end if;

  -- Kav cannot complete Kurt's dare
  perform set_config('request.jwt.claims', json_build_object('sub', kav, 'role', 'authenticated')::text, true);
  failed := false;
  begin perform public.complete_assignment(kurt_assignment, 'not me'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: completed someone else''s dare'; end if;

  -- Kurt completes his dare; repeating it returns the same completion
  perform set_config('request.jwt.claims', json_build_object('sub', kurt, 'role', 'authenticated')::text, true);
  cid := public.complete_assignment(kurt_assignment, '  Did 1 LeetCode, medium, 45 min ');
  cid2 := public.complete_assignment(kurt_assignment, 'again');
  if cid <> cid2 then raise exception 'FAIL: complete not idempotent'; end if;
  if (select proof_text from public.completions where id = cid) <> 'Did 1 LeetCode, medium, 45 min' then raise exception 'FAIL: proof text'; end if;
  if (select status from public.assignments where id = kurt_assignment) <> 'completed' then raise exception 'FAIL: status not completed'; end if;

  -- Kurt cannot cheer himself
  failed := false;
  begin insert into public.cheers (completion_id, group_id, user_id) values (cid, gid, kurt); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: cheered own completion'; end if;

  -- Kav cheers once; a duplicate fire is rejected
  perform set_config('request.jwt.claims', json_build_object('sub', kav, 'role', 'authenticated')::text, true);
  insert into public.cheers (completion_id, group_id, user_id) values (cid, gid, kav);
  failed := false;
  begin insert into public.cheers (completion_id, group_id, user_id) values (cid, gid, kav); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: duplicate cheer'; end if;

  -- Zed cannot cheer into a group he is not in
  perform set_config('request.jwt.claims', json_build_object('sub', zed, 'role', 'authenticated')::text, true);
  failed := false;
  begin insert into public.cheers (completion_id, group_id, user_id) values (cid, gid, zed); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL: outsider cheered'; end if;

  -- solo group: the universe picks (null picker)
  g := public.create_group('Just Zed');
  solo := g.id;
  insert into public.fear_items (group_id, user_id, title, difficulty) values (solo, zed, 'Cold shower', 4);
  pid := public.generate_daily_prompt(solo, date '2026-12-10');
  if not exists (select 1 from public.assignments where daily_prompt_id = pid and assignee_id = zed and picker_id is null) then
    raise exception 'FAIL: solo group should get a universe pick';
  end if;

  -- three players over 30 days: every day is a derangement (no self pick, each picks exactly once)
  perform set_config('request.jwt.claims', json_build_object('sub', maya, 'role', 'authenticated')::text, true);
  insert into public.fear_items (group_id, user_id, title, difficulty) values (gid, maya, 'Call the dentist', 4);
  for d in 1..30 loop
    pid := public.generate_daily_prompt(gid, date '2027-01-01' + d);
    if (select count(*) from public.assignments where daily_prompt_id = pid) <> 3 then raise exception 'FAIL: day % not 3 assignments', d; end if;
    if (select count(distinct picker_id) from public.assignments where daily_prompt_id = pid) <> 3 then raise exception 'FAIL: day % picker repeated', d; end if;
    if exists (select 1 from public.assignments where daily_prompt_id = pid and picker_id = assignee_id) then raise exception 'FAIL: day % self pick', d; end if;
  end loop;

  -- the CHECK constraint itself, bypassing RLS as the table owner
  execute 'reset role';
  failed := false;
  begin
    insert into public.assignments (daily_prompt_id, group_id, picker_id, assignee_id, fear_item_id)
    select pid, gid, maya, maya, f.id from public.fear_items f where f.user_id = maya limit 1;
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'FAIL: CHECK constraint allowed a self pick'; end if;

  raise exception 'ALL PASS';
end;
$$;
