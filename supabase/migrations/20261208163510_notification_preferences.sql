begin;
set local lock_timeout = '5s';

-- Absence means enabled, including for every existing account. Security
-- notices and non-inbox features do not have a corresponding mute category.
create type interoom_private.notification_category as enum (
  'dm', 'post_reply', 'comment_reply', 'mention', 'friend_request', 'friend_accepted',
  'study_request', 'study_approved', 'study_discussion'
);
create table interoom_private.notification_mutes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  category interoom_private.notification_category not null,
  primary key (user_id, category)
);
alter table interoom_private.notification_mutes enable row level security;
revoke all on interoom_private.notification_mutes from public, anon, authenticated;

create function interoom_private.notification_preferences() returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  return array(select category::text from interoom_private.notification_mutes where user_id = actor order by category);
end;
$$;
create function interoom_private.set_notification_preference(notice_category text, enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  chosen interoom_private.notification_category := notice_category::interoom_private.notification_category;
begin
  if chosen is null or enabled is null then raise exception 'Choose a notification preference.' using errcode = '22023'; end if;
  if enabled then
    delete from interoom_private.notification_mutes m where m.user_id = actor and m.category = chosen;
  else
    insert into interoom_private.notification_mutes(user_id, category) values(actor, chosen) on conflict do nothing;
  end if;
end;
$$;
create function public.notification_preferences() returns text[]
language sql stable security invoker set search_path = '' as $$ select interoom_private.notification_preferences(); $$;
create function public.set_notification_preference(notice_category text, enabled boolean) returns void
language sql security invoker set search_path = '' as $$ select interoom_private.set_notification_preference($1,$2); $$;
revoke all on function public.notification_preferences(), public.set_notification_preference(text,boolean),
  interoom_private.notification_preferences(), interoom_private.set_notification_preference(text,boolean) from public, anon, authenticated;
grant execute on function public.notification_preferences(), public.set_notification_preference(text,boolean),
  interoom_private.notification_preferences(), interoom_private.set_notification_preference(text,boolean) to authenticated;

create or replace function interoom_private.notice_add(actor uuid,recipient uuid,notice_kind text,dedupe_key text,
  post uuid default null,reply uuid default null,conversation uuid default null,message_seq bigint default null)
returns void language plpgsql security definer set search_path='' as $$
declare preference text;
begin
  if actor is distinct from auth.uid() or recipient is null or recipient=actor
    or not interoom_private.dm_is_member()
    or not exists(select 1 from auth.users u join public.profiles p on p.id=u.id
      where u.id=recipient and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false))
    or exists(select 1 from public.user_blocks b where
      (b.blocker_id=actor and b.blocked_id=recipient) or (b.blocker_id=recipient and b.blocked_id=actor)) then return; end if;
  -- Keep reply notices compatible with older clients. A direct reply to a
  -- member's comment is classified as a comment reply even on their own post.
  preference := case when notice_kind <> 'reply' then notice_kind
    when exists (select 1 from public.replies r join public.replies parent on parent.id = r.parent_reply_id
      where r.id = reply and parent.author_id = recipient) then 'comment_reply'
    else 'post_reply' end;
  if exists (select 1 from interoom_private.notification_mutes m where m.user_id = recipient
    and (m.category::text = preference or (m.category = 'study_discussion' and notice_kind = 'reply'
      and exists (select 1 from public.posts p where p.id = post and starts_with(p.room_id, 'campus-study-'))))) then
    return;
  end if;
  -- One actor lock avoids inverted recipient locks in multi-mention posts.
  perform pg_advisory_xact_lock(hashtextextended('notice-actor:'||actor::text,0));
  if notice_kind='dm' then
    insert into public.notifications(recipient_id,actor_id,kind,event_key,conversation_id,message_sequence)
      values(recipient,actor,notice_kind,dedupe_key,conversation,message_seq)
      on conflict(recipient_id,event_key) do update set message_sequence=excluded.message_sequence,
        updated_at=clock_timestamp(),version=public.notifications.version+1,read_at=null,unavailable=false;
  elsif not exists(select 1 from public.notifications n where n.recipient_id=recipient and n.event_key=dedupe_key) then
    -- Limits affect notifications only; the underlying post/reply still succeeds.
    if (select count(*) from public.notifications n where n.recipient_id=recipient and n.actor_id=actor
        and n.created_at>clock_timestamp()-interval '1 hour')>=20
      or (select count(*) from public.notifications n where n.recipient_id=recipient
        and n.created_at>clock_timestamp()-interval '1 day')>=200 then return; end if;
    insert into public.notifications(recipient_id,actor_id,kind,event_key,post_id,reply_id)
      values(recipient,actor,notice_kind,dedupe_key,post,reply) on conflict do nothing;
  end if;
end;
$$;

create or replace function interoom_private.notice_community_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_id uuid; post_room text;
begin
  if tg_op='DELETE' then
    if tg_table_name='posts' then
      update public.notifications set unavailable=true,read_at=coalesce(read_at,clock_timestamp()) where post_id=old.id;
      update public.room_activity set active=false where view='posts' and entry_id=old.id;
    elsif tg_table_name='replies' then
      update public.notifications set unavailable=true,read_at=coalesce(read_at,clock_timestamp()) where reply_id=old.id;
    elsif tg_table_name='messages' then
      update public.room_activity set active=false where view='chat' and entry_id=old.id;
    end if;
    return old;
  end if;
  if tg_table_name in ('posts','messages') then
    if starts_with(new.room_id, 'campus-') then return new; end if;
    insert into public.room_activity(room_id,view,entry_id,actor_id)
      values(new.room_id,case when tg_table_name='posts' then 'posts' else 'chat' end,new.id,new.author_id);
    if tg_table_name='posts' then perform interoom_private.notice_mentions(new.author_id,new.body,new.id); end if;
  else
    select author_id,room_id into owner_id,post_room from public.posts where id=new.post_id;
    if starts_with(post_room, 'campus-') then return new; end if;
    if tg_table_name='replies' then
      perform interoom_private.notice_add(new.author_id,owner_id,'reply','reply:'||new.id::text,new.post_id,new.id);
      -- A muted reply may still generate a mention if the owner was tagged.
      perform interoom_private.notice_mentions(new.author_id,new.body,new.post_id,new.id,
        case when exists (select 1 from public.notifications n where n.recipient_id = owner_id
          and n.event_key = 'reply:' || new.id::text) then owner_id end);
    else
      perform interoom_private.notice_add(new.author_id,owner_id,'reaction','reaction:'||new.post_id::text||':'||new.author_id::text,new.post_id);
    end if;
  end if;
  return new;
end;
$$;

commit;
