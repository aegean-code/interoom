begin;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('post-images', 'post-images', false, 1048576, array['image/jpeg']);

-- Clients cannot create signed URLs or upload bytes directly. The image
-- handler checks visibility with the caller's JWT before reading the bucket.
create policy post_images_server_only on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'post-images') with check (bucket_id <> 'post-images');

create table public.post_images (
  id uuid primary key default gen_random_uuid(),
  uploader_id uuid references public.profiles(id) on delete set null,
  post_id uuid references public.posts(id) on delete set null,
  original_post_id uuid,
  position smallint check (position between 1 and 4),
  created_at timestamptz not null default now(),
  ready_at timestamptz,
  cleanup_started boolean not null default false,
  unique (post_id, position)
);
alter table public.post_images enable row level security;
revoke all on public.post_images from public, anon, authenticated;
grant select (id, post_id, position) on public.post_images to authenticated;
grant select, delete, update (ready_at) on public.post_images to service_role;
create policy post_images_visible on public.post_images for select to authenticated
  using (ready_at is not null and exists (select 1 from public.posts p where p.id = post_id));
create index post_images_uploader on public.post_images(uploader_id, created_at);
create index post_images_cleanup on public.post_images(created_at, id) where post_id is null;
create index moderation_post_images on interoom_private.moderation_cases(target_id) where kind = 'post';

create function public.post_image_eligible() returns boolean
language sql stable security invoker set search_path = '' as $$
  select interoom_private.dm_is_member();
$$;
revoke all on function public.post_image_eligible() from public, anon, authenticated;
grant execute on function public.post_image_eligible() to authenticated;

create function public.post_image_reserve(uploader uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare image_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('post-image-owner:' || uploader::text, 0));
  if (select count(*) from public.post_images where uploader_id = uploader) >= 200
    or (select count(*) from public.post_images where uploader_id = uploader and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Image upload limit reached.' using errcode = 'P0001';
  end if;
  insert into public.post_images(uploader_id) values(uploader) returning id into image_id;
  return image_id;
end;
$$;
revoke all on function public.post_image_reserve(uuid) from public, anon, authenticated;
grant execute on function public.post_image_reserve(uuid) to service_role;

-- Serialize a post report with post deletion so the cleanup queue cannot
-- discard an image while a moderation case for it is being recorded.
create function interoom_private.lock_reported_post() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.target_kind = 'post' then
    perform 1 from public.posts where id = new.target_id for key share;
    if not found then raise exception 'Post is unavailable.' using errcode = '42501'; end if;
  end if;
  return new;
end;
$$;
revoke all on function interoom_private.lock_reported_post() from public, anon, authenticated;
create trigger lock_reported_post after insert on public.reports
  for each row execute function interoom_private.lock_reported_post();

-- Mark candidates before touching blob storage. A failed storage removal
-- leaves the rows available to retry and unavailable for a future publish.
create function public.post_image_sweep() returns uuid[]
language sql security definer set search_path = '' as $$
  with candidates as (
    select i.id from public.post_images i
    where i.post_id is null and i.created_at < now() - interval '1 day'
      and not exists (select 1 from interoom_private.moderation_cases c
        where c.kind = 'post' and c.target_id = i.original_post_id)
    order by i.created_at, i.id limit 100 for update skip locked
  ), marked as (
    update public.post_images i set cleanup_started = true from candidates c
    where i.id = c.id and i.post_id is null returning i.id
  )
  select array(select id from marked);
$$;
revoke all on function public.post_image_sweep() from public, anon, authenticated;
grant execute on function public.post_image_sweep() to service_role;

create table interoom_private.post_publish_requests (
  author_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  post_id uuid not null,
  room_id text not null,
  primary key (author_id, request_id)
);
alter table interoom_private.post_publish_requests enable row level security;
revoke all on interoom_private.post_publish_requests from public, anon, authenticated;

create function interoom_private.publish_post(
  request_id uuid, target_room text, title text, body text, image_ids uuid[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  existing interoom_private.post_publish_requests;
  new_post uuid;
  claimed integer;
begin
  if request_id is null then raise exception 'A publish request ID is required.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('publish-post:' || actor::text, 0));
  select * into existing from interoom_private.post_publish_requests r
    where r.author_id = actor and r.request_id = publish_post.request_id;
  target_room := coalesce(existing.room_id, target_room);
  if not exists (select 1 from public.rooms where id = target_room)
    or (starts_with(target_room, 'campus-') and not interoom_private.campus_room_access(target_room)) then
    raise exception 'You cannot post in this room.' using errcode = '42501';
  end if;
  if existing.post_id is not null then
    return jsonb_build_object('id', existing.post_id, 'room_id', target_room);
  end if;
  image_ids := coalesce(image_ids, array[]::uuid[]);
  if coalesce(cardinality(image_ids), 0) > 4 or coalesce(array_ndims(image_ids), 1) <> 1
    or char_length(coalesce(btrim(body), '')) not between 1 and 2000
    or char_length(coalesce(btrim(title), '')) > 120 then
    raise exception 'Check post length and attachment count.' using errcode = '22023';
  end if;

  insert into public.posts(room_id, author_id, title, body)
    values (target_room, actor, nullif(btrim(title), ''), btrim(body)) returning id into new_post;
  update public.post_images i set post_id = new_post, original_post_id = new_post, position = a.position
    from unnest(image_ids) with ordinality as a(image_id, position)
    where i.id = a.image_id and i.uploader_id = actor and i.post_id is null and i.original_post_id is null
      and i.ready_at is not null and not i.cleanup_started;
  get diagnostics claimed = row_count;
  if claimed <> cardinality(image_ids) then
    raise exception 'One or more images are unavailable.' using errcode = 'P0002';
  end if;
  insert into interoom_private.post_publish_requests values(actor, request_id, new_post, target_room);
  return jsonb_build_object('id', new_post, 'room_id', target_room);
end;
$$;

create function public.publish_post(
  request_id uuid, target_room text, title text, body text, image_ids uuid[] default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select interoom_private.publish_post(request_id, target_room, title, body, image_ids);
$$;
revoke all on function public.publish_post(uuid, text, text, text, uuid[]),
  interoom_private.publish_post(uuid, text, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.publish_post(uuid, text, text, text, uuid[]),
  interoom_private.publish_post(uuid, text, text, text, uuid[]) to authenticated;

commit;
