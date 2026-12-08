begin;
set local lock_timeout = '5s';

-- Draft uploads remain shared. Once claimed, original_post_id marks an image
-- as used even if its live owner is deleted or removes the attachment.
alter table public.post_images
  add column reply_id uuid references public.replies(id) on delete set null,
  add column original_reply_id uuid,
  add constraint post_images_reply_position unique (reply_id, position) deferrable initially deferred,
  add constraint post_images_reply_owner check (
    (original_reply_id is null or (original_post_id is not null and post_id is null))
    and (reply_id is null or (reply_id is not distinct from original_reply_id
      and position is not null and position between 1 and 3))
  );
grant select (reply_id) on public.post_images to authenticated;
alter policy post_images_visible on public.post_images using (
  ready_at is not null and (
    exists (select 1 from public.posts p where p.id = post_id)
    or ((select interoom_private.dm_is_member()) and exists (select 1 from public.replies r where r.id = reply_id))
  )
);
create index post_images_detached_idx on public.post_images(created_at, id) where post_id is null and reply_id is null;
drop index public.post_images_cleanup;

-- An image-only reply uses an empty body. Existing clients can still write
-- text directly. The deferred check sees images claimed in the same transaction.
alter table public.replies drop constraint replies_body_check,
  add constraint replies_body_length check (char_length(btrim(body)) <= 1000);
create function interoom_private.require_reply_content() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.replies r where r.id = new.id and r.body !~ '[^[:space:]]')
    and not exists (select 1 from public.post_images i where i.reply_id = new.id and i.ready_at is not null) then
    raise exception 'Write a reply or attach an image.' using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger require_reply_content after insert or update of body on public.replies
  deferrable initially deferred for each row execute function interoom_private.require_reply_content();
revoke all on function interoom_private.require_reply_content() from public, anon, authenticated;

create table interoom_private.reply_publish_requests (
  author_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  reply_id uuid not null,
  post_id uuid not null,
  primary key (author_id, request_id)
);
alter table interoom_private.reply_publish_requests enable row level security;
revoke all on interoom_private.reply_publish_requests from public, anon, authenticated;

create function interoom_private.save_reply(
  target_post uuid, body text, image_ids uuid[], parent_comment uuid, request_id uuid,
  target_reply uuid, expected_edit timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  reply_body text := btrim(coalesce(body, ''));
  images uuid[] := coalesce(image_ids, array[]::uuid[]);
  reply uuid;
  existing interoom_private.reply_publish_requests;
  prior public.replies;
  current_images uuid[];
  claimed integer;
begin
  if coalesce(array_ndims(images), 1) <> 1 or cardinality(images) > 3
    or char_length(reply_body) > 1000 or (reply_body !~ '[^[:space:]]' and cardinality(images) = 0) then
    raise exception 'Write a reply or attach up to three images.' using errcode = '22023';
  end if;

  -- Mirror the post and reply visibility rules for this privileged write.
  perform 1 from public.posts p where p.id = target_post and not p.moderated
    and not interoom_private.dm_blocked(p.author_id)
    and (not starts_with(p.room_id, 'campus-') or interoom_private.campus_room_access(p.room_id)) for share;
  if not found then raise exception 'Discussion unavailable.' using errcode = '42501'; end if;

  if target_reply is null then
    if request_id is null then raise exception 'A reply request ID is required.' using errcode = '22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended('reply-publish:' || actor::text || ':' || request_id::text, 0));
    select * into existing from interoom_private.reply_publish_requests r
      where r.author_id = actor and r.request_id = save_reply.request_id;
    if found then
      if existing.post_id <> target_post then raise exception 'Reply request already used.' using errcode = '22023'; end if;
      return existing.reply_id;
    end if;
    if parent_comment is not null then
      perform 1 from public.replies r where r.id = parent_comment and r.post_id = target_post and not r.moderated
        and not interoom_private.dm_blocked(r.author_id) for share;
      if not found then raise exception 'Parent reply unavailable.' using errcode = '42501'; end if;
    end if;
    insert into public.replies(post_id, parent_reply_id, author_id, body)
      values(target_post, parent_comment, actor, reply_body) returning id into reply;
    insert into interoom_private.reply_publish_requests values(actor, request_id, reply, target_post);
  else
    select * into prior from public.replies r where r.id = target_reply and r.post_id = target_post
      and r.author_id = actor and not r.moderated for update;
    if not found then raise exception 'Reply unavailable.' using errcode = '42501'; end if;
    reply := prior.id;
    select array(select id from public.post_images where reply_id = reply order by position) into current_images;
    if prior.body = reply_body and current_images = images then return reply; end if;
    if prior.edited_at is distinct from expected_edit then
      raise exception 'Reply changed. Refresh before editing.' using errcode = '40001';
    end if;
    update public.replies set body = reply_body, edited_at = clock_timestamp() where id = reply;
    update public.post_images i set reply_id = null where i.reply_id = reply
      and not exists (select 1 from unnest(images) a(id) where a.id = i.id);
  end if;

  update public.post_images i set reply_id = reply, original_reply_id = reply, original_post_id = target_post, position = a.position
    from unnest(images) with ordinality as a(id, position)
    where i.id = a.id and i.uploader_id = actor and i.ready_at is not null and not i.cleanup_started
      and (i.reply_id = reply or (i.post_id is null and i.original_post_id is null));
  get diagnostics claimed = row_count;
  if claimed <> cardinality(images) then
    raise exception 'One or more reply images are unavailable.' using errcode = 'P0002';
  end if;
  return reply;
end;
$$;

create function public.save_reply(
  target_post uuid, body text, image_ids uuid[], parent_comment uuid default null,
  request_id uuid default null, target_reply uuid default null, expected_edit timestamptz default null
) returns uuid language sql security invoker set search_path = '' as $$
  select interoom_private.save_reply($1,$2,$3,$4,$5,$6,$7);
$$;
revoke all on function public.save_reply(uuid,text,uuid[],uuid,uuid,uuid,timestamptz),
  interoom_private.save_reply(uuid,text,uuid[],uuid,uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.save_reply(uuid,text,uuid[],uuid,uuid,uuid,timestamptz),
  interoom_private.save_reply(uuid,text,uuid[],uuid,uuid,uuid,timestamptz) to authenticated;

create or replace function public.post_thread_with_badges(target_post uuid, parent_comment uuid default null,
  newest_first boolean default false, page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(r.item || jsonb_build_object('reply_images', i.images) order by r.ordinal), '[]'::jsonb)
  from jsonb_array_elements(interoom_private.attach_author_badges(public.post_thread($1,$2,$3,$4)))
    with ordinality as r(item, ordinal)
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'position', position) order by position), '[]'::jsonb) as images
    from public.post_images where reply_id = (r.item->>'id')::uuid
  ) i;
$$;

create table interoom_private.reply_report_images (
  case_id uuid not null references interoom_private.moderation_cases(id) on delete cascade,
  image_id uuid not null references public.post_images(id) on delete restrict,
  position smallint not null,
  primary key (case_id, image_id)
);
alter table interoom_private.reply_report_images enable row level security;
revoke all on interoom_private.reply_report_images from public, anon, authenticated;
create index reply_report_images_image_idx on interoom_private.reply_report_images(image_id);

-- The existing report policy runs first. Lock the reply before the existing
-- report trigger captures the text so evidence matches the same revision.
create function interoom_private.lock_reported_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.replies where id = new.target_id and not moderated for share;
  if not found then raise exception 'Reply unavailable.' using errcode = '42501'; end if;
  return new;
end;
$$;
create trigger lock_reported_reply after insert on public.reports for each row
  when (new.target_kind = 'reply') execute function interoom_private.lock_reported_reply();

create function interoom_private.capture_reply_report_images() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into interoom_private.reply_report_images(case_id, image_id, position)
    select new.id, id, position from public.post_images where reply_id = new.target_id and ready_at is not null;
  return new;
end;
$$;
create trigger capture_reply_report_images after insert on interoom_private.moderation_cases for each row
  when (new.kind = 'reply') execute function interoom_private.capture_reply_report_images();
revoke all on function interoom_private.lock_reported_reply(), interoom_private.capture_reply_report_images()
  from public, anon, authenticated;

create function interoom_private.reply_report_images(report_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if not exists (
    select 1 from interoom_private.moderation_cases c where c.id = report_id and c.kind = 'reply'
      and (public.is_community_admin() or (c.campus_room_id is not null
        and interoom_private.campus_can_manage(c.campus_room_id)
        and c.reporter_id is distinct from actor and c.author_id is distinct from actor))
  ) then raise exception 'Report evidence unavailable.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', image_id, 'position', position) order by position)
    from interoom_private.reply_report_images where case_id = report_id), '[]'::jsonb);
end;
$$;
create function public.reply_report_images(report_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select interoom_private.reply_report_images($1); $$;
revoke all on function public.reply_report_images(uuid), interoom_private.reply_report_images(uuid) from public, anon, authenticated;
grant execute on function public.reply_report_images(uuid), interoom_private.reply_report_images(uuid) to authenticated;

create or replace function public.post_image_sweep() returns uuid[]
language sql security definer set search_path = '' as $$
  with candidates as (
    select i.id from public.post_images i
    where i.post_id is null and i.reply_id is null and i.created_at < now() - interval '1 day'
      and not exists (select 1 from interoom_private.reply_report_images e where e.image_id = i.id)
      and (i.original_reply_id is not null or not exists (select 1 from interoom_private.moderation_cases c
        where c.kind = 'post' and c.target_id = i.original_post_id))
    order by i.created_at, i.id limit 100 for update skip locked
  ), marked as (
    update public.post_images i set cleanup_started = true from candidates c
    where i.id = c.id and i.post_id is null and i.reply_id is null returning i.id
  )
  select array(select id from marked);
$$;

commit;
