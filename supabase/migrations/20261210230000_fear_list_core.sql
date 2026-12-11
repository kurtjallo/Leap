-- Fear-list game, v0.1 slice.
-- Loop: join group -> list a fear -> friend picks for you -> complete it -> everyone sees it live.
-- The game's one rule (you never pick for yourself) lives here, not in the UI.

-- ---------------------------------------------------------------- tables

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique,
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.fear_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  difficulty int not null check (difficulty between 1 and 5),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.daily_prompts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  prompt_date date not null,
  theme text,
  created_at timestamptz not null default now(),
  unique (group_id, prompt_date)
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  daily_prompt_id uuid not null references public.daily_prompts (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  -- null picker = "the universe picked for you" (solo group)
  picker_id uuid references public.profiles (id) on delete set null,
  assignee_id uuid not null references public.profiles (id) on delete cascade,
  fear_item_id uuid not null references public.fear_items (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'completed')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint no_self_pick check (picker_id <> assignee_id),
  constraint completed_at_matches_status check ((status = 'completed') = (completed_at is not null)),
  unique (daily_prompt_id, assignee_id),
  unique (daily_prompt_id, picker_id)
);

create table public.completions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null unique references public.assignments (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  proof_text text check (char_length(proof_text) <= 500),
  created_at timestamptz not null default now()
);

create table public.cheers (
  id uuid primary key default gen_random_uuid(),
  completion_id uuid not null references public.completions (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null default '🔥' check (emoji in ('🔥', '💪', '👏', '😤')),
  created_at timestamptz not null default now(),
  unique (completion_id, user_id, emoji)
);

create index on public.group_members (user_id);
create index on public.groups (created_by);
create index on public.fear_items (group_id, user_id, is_active);
create index on public.fear_items (user_id);
create index on public.assignments (group_id, daily_prompt_id);
create index on public.assignments (assignee_id);
create index on public.assignments (picker_id);
create index on public.assignments (fear_item_id);
create index on public.completions (group_id);
create index on public.completions (user_id);
create index on public.cheers (group_id);
create index on public.cheers (user_id);

-- ---------------------------------------------------------------- profile on signup

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 40), ''), 'Player'));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- assignment integrity

-- A picker may only hand out the assignee's own item from this group, and nothing but status may change later.
create function public.validate_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.fear_items f
    where f.id = new.fear_item_id and f.user_id = new.assignee_id and f.group_id = new.group_id
  ) then
    raise exception 'fear item must belong to the assignee in this group';
  end if;
  if not exists (
    select 1 from public.daily_prompts p where p.id = new.daily_prompt_id and p.group_id = new.group_id
  ) then
    raise exception 'daily prompt belongs to another group';
  end if;
  if tg_op = 'UPDATE' and (
    new.picker_id is distinct from old.picker_id
    or new.assignee_id <> old.assignee_id
    or new.fear_item_id <> old.fear_item_id
    or new.daily_prompt_id <> old.daily_prompt_id
  ) then
    raise exception 'only the status of an assignment can change';
  end if;
  return new;
end;
$$;

create trigger validate_assignment
  before insert or update on public.assignments
  for each row execute function public.validate_assignment();

-- ---------------------------------------------------------------- RLS: membership is the gate

create function public.is_member(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members m where m.group_id = gid and m.user_id = (select auth.uid())
  );
$$;

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.fear_items enable row level security;
alter table public.daily_prompts enable row level security;
alter table public.assignments enable row level security;
alter table public.completions enable row level security;
alter table public.cheers enable row level security;

create policy "profiles readable" on public.profiles for select to authenticated using (true);
create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "members read group" on public.groups for select to authenticated
  using (public.is_member(id));

create policy "members read members" on public.group_members for select to authenticated
  using (public.is_member(group_id));

create policy "members read items" on public.fear_items for select to authenticated
  using (public.is_member(group_id));
create policy "add own items" on public.fear_items for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_member(group_id));
create policy "edit own items" on public.fear_items for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_member(group_id));
create policy "delete own items" on public.fear_items for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "members read prompts" on public.daily_prompts for select to authenticated
  using (public.is_member(group_id));

-- Everyone in the group sees every pick. Writes go through generate_daily_prompt / complete_assignment only.
create policy "members read assignments" on public.assignments for select to authenticated
  using (public.is_member(group_id));

create policy "members read completions" on public.completions for select to authenticated
  using (public.is_member(group_id));

create policy "members read cheers" on public.cheers for select to authenticated
  using (public.is_member(group_id));
create policy "cheer a friend" on public.cheers for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_member(group_id)
    and exists (
      select 1 from public.completions c
      where c.id = completion_id and c.group_id = cheers.group_id and c.user_id <> (select auth.uid())
    )
  );
create policy "remove own cheer" on public.cheers for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- RPCs

create function public.create_group(p_name text)
returns public.groups
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  g public.groups;
  code text;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  loop
    code := (
      select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
      from generate_series(1, 6)
    );
    begin
      insert into public.groups (name, invite_code, created_by)
      values (btrim(p_name), code, uid)
      returning * into g;
      exit;
    exception when unique_violation then
      -- invite code collision: draw another
    end;
  end loop;
  insert into public.group_members (group_id, user_id, role) values (g.id, uid, 'admin');
  return g;
end;
$$;

-- Invite codes are checked server-side so clients can't list or brute-force groups.
create function public.join_group(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  gid uuid;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select id into gid from public.groups where invite_code = upper(btrim(p_code));
  if gid is null then
    raise exception 'invalid invite code' using errcode = 'P0002';
  end if;
  insert into public.group_members (group_id, user_id) values (gid, uid) on conflict do nothing;
  return gid;
end;
$$;

-- The daily engine. Idempotent per (group, date): a second call returns the existing prompt.
-- Pairing: shuffle members who have an active item; each picks for the next one in the shuffled
-- ring, so nobody picks for themselves and everybody picks exactly once.
create function public.generate_daily_prompt(p_group_id uuid, p_date date default current_date)
returns uuid
language plpgsql
security definer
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
  if not public.is_member(p_group_id) then
    raise exception 'not a member of this group' using errcode = '42501';
  end if;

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

-- Marks your own dare done and posts the proof in one transaction. Safe to call twice.
create function public.complete_assignment(p_assignment_id uuid, p_proof_text text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.assignments;
  cid uuid;
begin
  select * into a from public.assignments where id = p_assignment_id for update;
  if not found or a.assignee_id <> auth.uid() then
    raise exception 'not your dare' using errcode = '42501';
  end if;
  if a.status = 'completed' then
    select id into cid from public.completions where assignment_id = a.id;
    return cid;
  end if;
  update public.assignments set status = 'completed', completed_at = now() where id = a.id;
  insert into public.completions (assignment_id, group_id, user_id, proof_text)
  values (a.id, a.group_id, a.assignee_id, nullif(btrim(p_proof_text), ''))
  returning id into cid;
  return cid;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.validate_assignment() from public, anon, authenticated;
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.create_group(text) from public, anon;
revoke execute on function public.join_group(text) from public, anon;
revoke execute on function public.generate_daily_prompt(uuid, date) from public, anon;
revoke execute on function public.complete_assignment(uuid, text) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.create_group(text) to authenticated;
grant execute on function public.join_group(text) to authenticated;
grant execute on function public.generate_daily_prompt(uuid, date) to authenticated;
grant execute on function public.complete_assignment(uuid, text) to authenticated;

-- ---------------------------------------------------------------- realtime

alter publication supabase_realtime add table
  public.group_members,
  public.fear_items,
  public.daily_prompts,
  public.assignments,
  public.completions,
  public.cheers;
