-- 1. Late joiners get a dare. Before, a member who joined or added their first item after
--    today's dares went out got nothing until tomorrow. Now a repeat call fills them in with a
--    "universe" pick (picker_id null): every friend already picked once today, and
--    unique (daily_prompt_id, picker_id) keeps it that way.
-- 2. A demo group anyone can join with code LEAPUP: five friends, their lists, six days of
--    history, and today's dares. private.seed_demo() rebuilds it; a cron job refreshes it daily.

create or replace function private.generate_daily_prompt_for(p_group_id uuid, p_date date)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  pid uuid;
  ring uuid[];
  n int;
  i int;
  assignee uuid;
  picker uuid;
  item uuid;
begin
  insert into public.daily_prompts (group_id, prompt_date)
  values (p_group_id, p_date)
  on conflict (group_id, prompt_date) do nothing;

  select id into pid from public.daily_prompts
  where group_id = p_group_id and prompt_date = p_date
  for update;

  if exists (select 1 from public.assignments where daily_prompt_id = pid) then
    insert into public.assignments (daily_prompt_id, group_id, picker_id, assignee_id, fear_item_id)
    select pid, p_group_id, null, m.user_id,
      (select f.id from public.fear_items f
       where f.group_id = p_group_id and f.user_id = m.user_id and f.is_active
       order by random() limit 1)
    from public.group_members m
    where m.group_id = p_group_id
      and exists (select 1 from public.fear_items f where f.group_id = p_group_id and f.user_id = m.user_id and f.is_active)
      and not exists (select 1 from public.assignments a where a.daily_prompt_id = pid and a.assignee_id = m.user_id);
    return pid;
  end if;

  select array_agg(m.user_id order by random()) into ring
  from public.group_members m
  where m.group_id = p_group_id
    and exists (
      select 1 from public.fear_items f
      where f.group_id = p_group_id and f.user_id = m.user_id and f.is_active
    );
  n := coalesce(array_length(ring, 1), 0);

  for i in 1..n loop
    assignee := ring[i];
    if n >= 2 then
      picker := ring[(i % n) + 1];
    else
      select m.user_id into picker from public.group_members m
      where m.group_id = p_group_id and m.user_id <> assignee
      order by random() limit 1;
    end if;

    select f.id into item from public.fear_items f
    where f.group_id = p_group_id and f.user_id = assignee and f.is_active
    order by random() limit 1;

    insert into public.assignments (daily_prompt_id, group_id, picker_id, assignee_id, fear_item_id)
    values (pid, p_group_id, picker, assignee, item);
  end loop;

  return pid;
end;
$$;

revoke execute on function private.generate_daily_prompt_for(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- demo group

create function private.seed_demo()
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Toronto')::date;
  people constant jsonb := '[
    {"id":"0de30000-0000-4000-a000-000000000001","name":"Maya","items":[["Call the dentist",3],["Go for a 20-minute run",2],["Reply to that email from March",4],["Read one chapter",1],["Ask for a raise",5]]},
    {"id":"0de30000-0000-4000-a000-000000000002","name":"Jordan","items":[["Clean out the car",2],["Take a cold shower",4],["Apply to one job",3],["Meditate for 10 minutes",1]]},
    {"id":"0de30000-0000-4000-a000-000000000003","name":"Priya","items":[["Solve one LeetCode problem",3],["Post on LinkedIn",4],["Call grandma",2],["Cook a real dinner",2]]},
    {"id":"0de30000-0000-4000-a000-000000000004","name":"Sam","items":[["Go to the gym",3],["Book the haircut",1],["Start the taxes",5],["Text an old friend",2]]},
    {"id":"0de30000-0000-4000-a000-000000000005","name":"Alex","items":[["Practice guitar for 15 minutes",2],["Delete 100 photos",1],["Sign up for the 5K",4],["Go outside for an hour",1]]}
  ]';
  -- days ago each person skipped; everything else gets done, which shapes their streaks
  skipped constant jsonb := '{"Maya":[],"Priya":[5],"Alex":[4,0],"Jordan":[3,1,0],"Sam":[1,0]}';
  proofs constant text[] := array[
    'Done. Took way less time than the dread did.',
    'Did it before coffee. Feeling unstoppable.',
    'Not pretty, but done.',
    'Honestly should have done this months ago.',
    'Photo or it didn''t happen: trust me, it happened.',
    'Done! Who picked this, I owe you one.',
    'Hated it for 5 minutes, loved it after.'
  ];
  p jsonb;
  it jsonb;
  gid uuid;
  d int;
  pid uuid;
  a record;
  cid uuid;
begin
  for p in select * from jsonb_array_elements(people) loop
    insert into auth.users (id, aud, role, is_anonymous, raw_user_meta_data)
    values ((p ->> 'id')::uuid, 'authenticated', 'authenticated', true, jsonb_build_object('display_name', p ->> 'name'))
    on conflict (id) do nothing;
  end loop;

  delete from public.groups where invite_code = 'LEAPUP';
  insert into public.groups (name, invite_code, created_by)
  values ('Leap Demo Crew', 'LEAPUP', '0de30000-0000-4000-a000-000000000001')
  returning id into gid;

  for p in select * from jsonb_array_elements(people) loop
    insert into public.group_members (group_id, user_id, role, joined_at)
    values (gid, (p ->> 'id')::uuid, case when p ->> 'name' = 'Maya' then 'admin' else 'member' end, now() - interval '7 days');
    for it in select * from jsonb_array_elements(p -> 'items') loop
      insert into public.fear_items (group_id, user_id, title, difficulty, created_at)
      values (gid, (p ->> 'id')::uuid, it ->> 0, (it ->> 1)::int, now() - interval '7 days');
    end loop;
  end loop;

  for d in reverse 6..0 loop
    pid := private.generate_daily_prompt_for(gid, today - d);
    update public.daily_prompts set created_at = (today - d) + time '07:00' where id = pid;
    for a in
      select x.id, x.assignee_id, pr.display_name
      from public.assignments x join public.profiles pr on pr.id = x.assignee_id
      where x.daily_prompt_id = pid
    loop
      continue when (skipped -> a.display_name) @> to_jsonb(d);
      update public.assignments
      set status = 'completed', completed_at = (today - d) + time '12:00' + (random() * interval '8 hours')
      where id = a.id;
      insert into public.completions (assignment_id, group_id, user_id, proof_text, created_at)
      select a.id, gid, a.assignee_id, proofs[1 + floor(random() * array_length(proofs, 1))::int], x.completed_at
      from public.assignments x where x.id = a.id
      returning id into cid;
      insert into public.cheers (completion_id, group_id, user_id, emoji)
      select cid, gid, m.user_id, (array['🔥', '💪', '👏', '😤'])[1 + floor(random() * 4)::int]
      from public.group_members m
      where m.group_id = gid and m.user_id <> a.assignee_id and random() < 0.6
      on conflict do nothing;
    end loop;
  end loop;

  return gid;
end;
$$;

revoke execute on function private.seed_demo() from public, anon, authenticated;

select private.seed_demo();

-- Fresh demo every day at 05:00 UTC (midnight Toronto in winter, 01:00 in summer).
select cron.schedule('reseed-demo', '0 5 * * *', $$select private.seed_demo()$$);
