-- Photo proof for a completed dare. Photos live in a private bucket at
-- <group_id>/<user_id>/<assignment_id>.<jpg|jpeg|png|webp>, readable only by the group, written
-- only by the assignee. The client uploads, then calls attach_proof_photo to link the photo to
-- its completion. complete_assignment is unchanged.

alter table public.completions add column proof_photo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proof-photos', 'proof-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Each policy matches the whole path against one regex before casting any segment to uuid, so a
-- malformed path is denied rather than raising a cast error. CASE keeps the cast behind the match.

create policy "proof photos: members read" on storage.objects for select to authenticated
  using (
    bucket_id = 'proof-photos'
    and case
      when name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
        then public.is_member((storage.foldername(name))[1]::uuid)
      else false
    end
  );

create policy "proof photos: assignee uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'proof-photos'
    and case
      when name ~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/){2}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
        then exists (
          select 1 from public.assignments a
          where a.id = split_part(storage.filename(name), '.', 1)::uuid
            and a.group_id = (storage.foldername(name))[1]::uuid
            and a.assignee_id = (storage.foldername(name))[2]::uuid
            and a.assignee_id = (select auth.uid())
        )
      else false
    end
  );

-- An update may not move the photo anywhere an upload could not go.
create policy "proof photos: uploader replaces" on storage.objects for update to authenticated
  using (bucket_id = 'proof-photos' and (storage.foldername(name))[2] = (select auth.uid())::text)
  with check (
    bucket_id = 'proof-photos'
    and case
      when name ~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/){2}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'
        then exists (
          select 1 from public.assignments a
          where a.id = split_part(storage.filename(name), '.', 1)::uuid
            and a.group_id = (storage.foldername(name))[1]::uuid
            and a.assignee_id = (storage.foldername(name))[2]::uuid
            and a.assignee_id = (select auth.uid())
        )
      else false
    end
  );

create policy "proof photos: uploader deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'proof-photos' and (storage.foldername(name))[2] = (select auth.uid())::text);

-- Links an uploaded photo to your own completion. The path must be the one an upload for this
-- assignment was allowed to use, and the object must already exist.
create function public.attach_proof_photo(p_assignment_id uuid, p_path text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.completions;
begin
  select * into c from public.completions where assignment_id = p_assignment_id for update;
  if not found or c.user_id is distinct from auth.uid() then
    raise exception 'not your completion' using errcode = '42501';
  end if;
  if p_path is null or p_path not in (
    select c.group_id || '/' || c.user_id || '/' || c.assignment_id || '.' || ext
    from unnest(array['jpg', 'jpeg', 'png', 'webp']) ext
  ) then
    raise exception 'proof photo path must be <group_id>/<user_id>/<assignment_id>.<jpg|jpeg|png|webp>' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'proof-photos' and o.name = p_path) then
    raise exception 'upload the photo before attaching it' using errcode = 'P0002';
  end if;
  update public.completions set proof_photo_path = p_path where id = c.id;
  return c.id;
end;
$$;

revoke execute on function public.attach_proof_photo(uuid, text) from public, anon;
grant execute on function public.attach_proof_photo(uuid, text) to authenticated;
