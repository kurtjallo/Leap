-- Read-only showcase for the public website: today's dares and recent completions from the demo
-- group, limited to its five seeded people so a visitor's chosen display name never shows publicly.
create function public.public_showcase()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  with g as (select id from public.groups where invite_code = 'LEAPUP'),
  cast_ids as (select unnest(array[
    '0de30000-0000-4000-a000-000000000001', '0de30000-0000-4000-a000-000000000002',
    '0de30000-0000-4000-a000-000000000003', '0de30000-0000-4000-a000-000000000004',
    '0de30000-0000-4000-a000-000000000005']::uuid[]) as id),
  today as (select (now() at time zone 'America/Toronto')::date as d)
  select json_build_object(
    'today', coalesce((
      select json_agg(json_build_object(
        'assignee', pa.display_name, 'picker', pp.display_name, 'title', f.title,
        'difficulty', f.difficulty, 'done', a.status = 'completed') order by a.status desc, pa.display_name)
      from public.assignments a
      join public.daily_prompts dp on dp.id = a.daily_prompt_id
      join public.profiles pa on pa.id = a.assignee_id
      left join public.profiles pp on pp.id = a.picker_id and pp.id in (select id from cast_ids)
      join public.fear_items f on f.id = a.fear_item_id
      where a.group_id = (select id from g) and dp.prompt_date = (select d from today)
        and a.assignee_id in (select id from cast_ids)), '[]'::json),
    'recent', coalesce((
      select json_agg(r) from (
        select pa.display_name as name, f.title, c.proof_text as proof, c.created_at as at,
          (select count(*) from public.cheers ch where ch.completion_id = c.id) as cheers
        from public.completions c
        join public.assignments a on a.id = c.assignment_id
        join public.profiles pa on pa.id = c.user_id
        join public.fear_items f on f.id = a.fear_item_id
        where c.group_id = (select id from g) and c.user_id in (select id from cast_ids)
        order by c.created_at desc limit 8) r), '[]'::json),
    'totals', json_build_object(
      'dares_done', (select count(*) from public.completions where group_id = (select id from g) and user_id in (select id from cast_ids)),
      'cheers', (select count(*) from public.cheers where group_id = (select id from g)),
      'players', (select count(*) from cast_ids))
  );
$$;

revoke execute on function public.public_showcase() from public;
grant execute on function public.public_showcase() to anon, authenticated;
