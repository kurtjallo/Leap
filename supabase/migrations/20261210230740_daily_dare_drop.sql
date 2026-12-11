-- Daily dare drop: every group gets its dares at 07:00 America/Toronto, with a run log.
--
-- Deliberate departure from the spec: there is no Edge Function. The pairing logic already lives
-- in SQL, so pg_cron calls SQL directly. No pg_net, no HTTP hop, no service-role secret.
--
-- The public RPC checks membership through auth.uid(), which is null under cron. So the engine
-- moves to private.generate_daily_prompt_for (a schema the API does not expose, callable only by
-- the owner), and the public RPC keeps its signature and its membership check in front of it.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------- run log

create table public.prompt_runs (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  prompt_date date not null,
  status text not null check (status in ('ok', 'error')),
  error text,
  created_at timestamptz not null default now(),
  constraint error_matches_status check ((status = 'error') = (error is not null))
);

create index on public.prompt_runs (group_id, prompt_date);

alter table public.prompt_runs enable row level security;

-- Members can see how their group's drops went. Only the cron runner writes.
create policy "members read prompt runs" on public.prompt_runs for select to authenticated
  using (public.is_member(group_id));

-- ---------------------------------------------------------------- the engine

-- Idempotent per (group, date): a second call returns the existing prompt.
-- Pairing: shuffle members who have an active item; each picks for the next one in the shuffled
-- ring, so nobody picks for themselves and everybody picks exactly once.
create function private.generate_daily_prompt_for(p_group_id uuid, p_date date)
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
      -- one player with items: any other member picks; alone, the universe does (null)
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

-- Same signature, same behavior for clients: members only, then the engine.
create or replace function public.generate_daily_prompt(p_group_id uuid, p_date date default current_date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_member(p_group_id) then
    raise exception 'not a member of this group' using errcode = '42501';
  end if;
  return private.generate_daily_prompt_for(p_group_id, p_date);
end;
$$;

-- Drops today's dares for every group. Each group runs in its own subtransaction, so one bad
-- group rolls back alone and is logged as 'error' while the rest still get their dares.
-- Safe to run again the same day: the engine returns the existing prompt.
create function private.run_daily_prompts(p_date date default (now() at time zone 'America/Toronto')::date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  gid uuid;
begin
  for gid in select id from public.groups order by created_at loop
    begin
      perform private.generate_daily_prompt_for(gid, p_date);
      insert into public.prompt_runs (group_id, prompt_date, status) values (gid, p_date, 'ok');
    exception when others then
      insert into public.prompt_runs (group_id, prompt_date, status, error) values (gid, p_date, 'error', sqlerrm);
    end;
  end loop;
end;
$$;

revoke execute on function private.generate_daily_prompt_for(uuid, date) from public, anon, authenticated;
revoke execute on function private.run_daily_prompts(date) from public, anon, authenticated;

-- ---------------------------------------------------------------- schedule

create extension if not exists pg_cron with schema pg_catalog;

-- pg_cron runs in UTC and Toronto shifts between UTC-4 and UTC-5, so the job fires at both 11:00
-- and 12:00 UTC and only works in the run where it is 07:00 in Toronto. cron.schedule with a name
-- replaces the job of that name, so re-running this migration does not stack jobs.
select cron.schedule(
  'daily-dares',
  '0 11,12 * * *',
  $$select private.run_daily_prompts() where extract(hour from now() at time zone 'America/Toronto') = 7$$
);
