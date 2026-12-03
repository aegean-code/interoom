begin;
set local lock_timeout = '5s';

create table interoom_private.campus_communities (
  room_id text primary key references public.rooms(id),
  institution_id uuid not null unique references public.institutions(id),
  created_at timestamptz not null default now(),
  check (room_id = 'campus-' || institution_id::text)
);

create table interoom_private.campus_applications (
  room_id text not null references interoom_private.campus_communities(room_id),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'revoked')),
  moderator boolean not null default false check (not moderator or status = 'approved'),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id) on delete set null,
  primary key (room_id, user_id)
);
create index campus_applications_user on interoom_private.campus_applications(user_id);
create index campus_applications_reviewer on interoom_private.campus_applications(reviewed_by) where reviewed_by is not null;
alter table interoom_private.campus_communities enable row level security;
alter table interoom_private.campus_applications enable row level security;
revoke all on interoom_private.campus_communities, interoom_private.campus_applications from public, anon, authenticated;

create function interoom_private.campus_is_approved(p_room text) returns boolean
language sql stable security definer set search_path = '' as $$
  select interoom_private.dm_is_member() and exists (
    select 1 from interoom_private.campus_communities c
    join public.institutions i on i.id = c.institution_id and i.listed
    join interoom_private.campus_applications a on a.room_id = c.room_id and a.status = 'approved'
    join interoom_private.profile_institutions pi on pi.user_id = a.user_id and pi.institution_id = i.id
    where c.room_id = p_room and a.user_id = (select auth.uid())
  );
$$;

create function interoom_private.campus_room_access(p_room text) returns boolean
language sql stable security definer set search_path = '' as $$
  select interoom_private.campus_is_approved(p_room) and exists (
    select 1 from public.room_memberships where room_id = p_room and user_id = (select auth.uid())
  );
$$;

create function interoom_private.campus_can_manage(p_room text) returns boolean
language sql stable security definer set search_path = '' as $$
  select interoom_private.dm_is_member() and exists (
    select 1 from interoom_private.campus_communities c
    join public.institutions i on i.id = c.institution_id and i.listed
    where c.room_id = p_room and (public.is_community_admin() or (
      interoom_private.campus_is_approved(p_room) and exists (
        select 1 from interoom_private.campus_applications a join public.ambassadors b on b.user_id = a.user_id
        where a.room_id = p_room and a.user_id = (select auth.uid()) and a.moderator
          and interoom_private.social_country_key(b.school) = interoom_private.social_country_key(i.name)
      )
    ))
  );
$$;

-- Existing room memberships, replies and reactions retain their current policies.
-- Reply and reaction access already checks the parent's posts policy.
create policy campus_room_catalog on public.rooms as restrictive for select to anon, authenticated
  using (not starts_with(id, 'campus-'));
create policy campus_posts_scope on public.posts as restrictive for all to authenticated
  using (not starts_with(room_id, 'campus-') or interoom_private.campus_room_access(room_id))
  with check (not starts_with(room_id, 'campus-') or interoom_private.campus_room_access(room_id));
create policy campus_membership_approval on public.room_memberships as restrictive for insert to authenticated
  with check (not starts_with(room_id, 'campus-') or interoom_private.campus_is_approved(room_id));
create policy campus_posts_only on public.messages as restrictive for all to authenticated
  using (not starts_with(room_id, 'campus-')) with check (not starts_with(room_id, 'campus-'));

create function interoom_private.campus_enable(p_institution uuid, p_description text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  school_name text;
  next_room text := 'campus-' || p_institution::text;
begin
  perform interoom_private.trust_require_admin();
  if p_description is null or char_length(trim(p_description)) > 500 then
    raise exception 'Use up to 500 characters for the community description.' using errcode = '22023';
  end if;
  select name into school_name from public.institutions where id = p_institution and listed for no key update;
  if not found then raise exception 'Choose a listed institution.' using errcode = '22023'; end if;

  -- Serialize position allocation for newly created rooms.
  perform pg_advisory_xact_lock(hashtextextended('interoom-campus-rooms', 0));
  insert into public.rooms (id, name, description, position)
    select next_room, school_name, trim(p_description), coalesce(max(position), 0) + 1 from public.rooms
    on conflict (id) do update set description = excluded.description;
  insert into interoom_private.campus_communities (room_id, institution_id)
    values (next_room, p_institution) on conflict (institution_id) do nothing;
end;
$$;

create function interoom_private.campus_directory(p_institution uuid, search_text text, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  term text := interoom_private.social_country_key(search_text);
begin
  if term is null or char_length(term) > 120 or page_number is null or page_number not between 0 and 10000 then
    raise exception 'Invalid campus search.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(result) order by linked desc, name, city, institution_id)
    from (
      select i.id as institution_id, c.room_id, i.name, i.kind, i.city, i.country_code, i.campus, r.description,
        (pi.institution_id is not null) as linked, a.status as application_status,
        interoom_private.campus_is_approved(c.room_id) as approved,
        interoom_private.campus_room_access(c.room_id) as joined,
        interoom_private.campus_can_manage(c.room_id) as can_manage
      from interoom_private.campus_communities c
      join public.institutions i on i.id = c.institution_id and i.listed
      join public.rooms r on r.id = c.room_id
      left join interoom_private.campus_applications a on a.room_id = c.room_id and a.user_id = actor
      left join interoom_private.profile_institutions pi on pi.user_id = actor and pi.institution_id = i.id
      where (p_institution is null or i.id = p_institution)
        and (term = '' or strpos(interoom_private.social_country_key(concat_ws(' ', i.name, i.city, i.campus, i.country_code)), term) > 0)
      order by linked desc, i.name, i.city, i.id limit 25 offset page_number::bigint * 24
    ) result
  ), '[]'::jsonb);
end;
$$;

create function interoom_private.campus_request_access(p_room text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  perform 1 from interoom_private.profile_institutions pi
  join interoom_private.campus_communities c on c.institution_id = pi.institution_id
  join public.institutions i on i.id = c.institution_id and i.listed
  where c.room_id = p_room and pi.user_id = actor for update of pi;
  if not found then raise exception 'Link this institution to your profile first.' using errcode = '42501'; end if;

  insert into interoom_private.campus_applications (room_id, user_id)
    values (p_room, actor) on conflict (room_id, user_id) do nothing;
end;
$$;

create function interoom_private.campus_members(p_room text, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if not interoom_private.campus_room_access(p_room) then raise exception 'Campus membership required.' using errcode = '42501'; end if;
  if page_number is null or page_number not between 0 and 10000 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return coalesce((
    with peers as materialized (
      select p.id, p.name, p.username, p.avatar_path
      from interoom_private.social_member_peers(actor) p
      join public.room_memberships m on m.user_id = p.id and m.room_id = p_room
      join interoom_private.campus_applications a on a.room_id = m.room_id and a.user_id = p.id and a.status = 'approved'
      join interoom_private.campus_communities c on c.room_id = m.room_id
      join interoom_private.profile_institutions pi on pi.user_id = p.id and pi.institution_id = c.institution_id
      where p.discoverable
    )
    select jsonb_agg(to_jsonb(entries) order by lower(name), id) from (
      select * from peers where (select count(*) from peers) >= 3
      order by lower(name), id limit 25 offset page_number::bigint * 24
    ) entries
  ), '[]'::jsonb);
end;
$$;

create function interoom_private.campus_applications(p_room text, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not interoom_private.campus_can_manage(p_room) then raise exception 'Campus moderation required.' using errcode = '42501'; end if;
  if page_number is null or page_number not between 0 and 10000 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(entries) order by (status = 'pending') desc, updated_at desc, user_id)
    from (
      select a.user_id, p.name, p.username, a.status, a.updated_at, a.version, a.moderator,
        (pi.user_id is not null) as linked,
        coalesce(interoom_private.social_country_key(v.school) = interoom_private.social_country_key(i.name), false) as verified_student,
        coalesce(interoom_private.social_country_key(b.school) = interoom_private.social_country_key(i.name), false) as ambassador
      from interoom_private.campus_applications a
      join public.profiles p on p.id = a.user_id
      join interoom_private.campus_communities c on c.room_id = a.room_id
      join public.institutions i on i.id = c.institution_id
      left join interoom_private.profile_institutions pi on pi.user_id = a.user_id and pi.institution_id = c.institution_id
      left join public.student_verifications v on v.user_id = a.user_id
      left join public.ambassadors b on b.user_id = a.user_id
      where a.room_id = p_room
      order by (a.status = 'pending') desc, a.updated_at desc, a.user_id limit 25 offset page_number::bigint * 24
    ) entries
  ), '[]'::jsonb);
end;
$$;

create function interoom_private.campus_review_access(p_room text, p_user uuid, p_version integer, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  admin boolean := public.is_community_admin();
  target interoom_private.campus_applications;
  school public.institutions;
begin
  if not interoom_private.campus_can_manage(p_room) or p_user = actor
    or (p_action in ('assign_moderator', 'remove_moderator') and not admin) then
    raise exception 'You cannot review this membership.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('approve', 'decline', 'revoke', 'assign_moderator', 'remove_moderator') then
    raise exception 'Choose a membership decision.' using errcode = '22023';
  end if;

  select i.* into school from interoom_private.campus_communities c
    join public.institutions i on i.id = c.institution_id and i.listed where c.room_id = p_room;
  if p_action in ('approve', 'assign_moderator') then
    perform 1 from interoom_private.profile_institutions pi
      where pi.user_id = p_user and pi.institution_id = school.id for update;
    if not found then raise exception 'The applicant no longer links this institution.' using errcode = '40001'; end if;
  end if;

  select * into target from interoom_private.campus_applications where room_id = p_room and user_id = p_user for update;
  if not found or target.version is distinct from p_version then
    raise exception 'Membership changed. Refresh and try again.' using errcode = '40001';
  end if;
  if target.moderator and not admin then raise exception 'An administrator must review this membership.' using errcode = '42501'; end if;
  if p_action = 'assign_moderator' and (target.status <> 'approved' or not exists (
    select 1 from public.ambassadors b where b.user_id = p_user
      and interoom_private.social_country_key(b.school) = interoom_private.social_country_key(school.name)
  )) then raise exception 'Choose an approved member with the matching ambassador role.' using errcode = '22023'; end if;

  update interoom_private.campus_applications
  set status = case p_action when 'approve' then 'approved' when 'decline' then 'declined' when 'revoke' then 'revoked' else status end,
    moderator = case p_action when 'assign_moderator' then true when 'approve' then moderator else false end,
    version = version + 1, updated_at = clock_timestamp(), reviewed_by = actor
  where room_id = p_room and user_id = p_user;
end;
$$;

create function interoom_private.campus_institution_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.institution_id = old.institution_id then return new; end if;
  update interoom_private.campus_applications a
    set status = 'revoked', moderator = false, version = version + 1, updated_at = clock_timestamp(), reviewed_by = null
    from interoom_private.campus_communities c
    where a.room_id = c.room_id and a.user_id = old.user_id and c.institution_id = old.institution_id
      and a.status in ('approved', 'pending');
  return null;
end;
$$;
create trigger campus_institution_changed after update of institution_id or delete
on interoom_private.profile_institutions for each row execute function interoom_private.campus_institution_changed();

alter table public.posts add column campus_pinned_at timestamptz;
create function interoom_private.campus_pin_post(p_room text, p_post uuid, pinned boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not interoom_private.campus_can_manage(p_room) then raise exception 'Campus moderation required.' using errcode = '42501'; end if;
  if pinned is null then raise exception 'Choose whether to pin this post.' using errcode = '22023'; end if;
  update public.posts set campus_pinned_at = case when pinned then coalesce(campus_pinned_at, clock_timestamp()) end
    where room_id = p_room and id = p_post and not moderated;
  if not found then raise exception 'This campus post is no longer available.' using errcode = '40001'; end if;
end;
$$;

alter table interoom_private.moderation_cases add column campus_room_id text references interoom_private.campus_communities(room_id);
create index campus_report_queue_idx on interoom_private.moderation_cases(campus_room_id, status, created_at desc)
where campus_room_id is not null;

create or replace function interoom_private.trust_capture_report() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); target_author uuid; snapshot text; reported_room text;
begin
  if actor is distinct from new.reporter_id then raise exception 'Report ownership required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('trust-report:'||actor::text,0));
  if (select count(*) from interoom_private.moderation_cases where reporter_id=actor and created_at>clock_timestamp()-interval '1 hour')>=10 then
    raise exception 'Please wait before submitting more reports.' using errcode='P0001'; end if;
  if tg_table_schema='interoom_private' then
    insert into interoom_private.moderation_cases(id,kind,target_id,reporter_id,author_id,body_snapshot,reason,created_at)
      values(new.id,'dm',new.message_id,actor,new.reported_user_id,new.message_snapshot,new.reason,new.created_at);
  else
    case new.target_kind
      when 'post' then select author_id,body,room_id into target_author,snapshot,reported_room from public.posts where id=new.target_id;
      when 'reply' then
        select r.author_id,r.body,p.room_id into target_author,snapshot,reported_room
        from public.replies r join public.posts p on p.id=r.post_id where r.id=new.target_id;
      when 'message' then select author_id,body into target_author,snapshot from public.messages where id=new.target_id;
    end case;
    insert into interoom_private.moderation_cases(id,kind,target_id,reporter_id,author_id,body_snapshot,reason,created_at,campus_room_id)
      values(new.id,new.target_kind,new.target_id,actor,target_author,snapshot,new.reason,new.created_at,
        (select room_id from interoom_private.campus_communities where room_id=reported_room));
  end if;
  return new;
end;
$$;

create or replace function interoom_private.trust_review_report(case_id uuid,expected_version integer,decision text,review_note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); target interoom_private.moderation_cases; hidden boolean;
begin
  if decision is null or decision not in ('resolve','dismiss','hide','restore') or review_note is null or char_length(trim(review_note)) not between 5 and 1000 then
    raise exception 'Choose a decision and add a 5–1000 character review note.' using errcode='22023'; end if;
  select * into target from interoom_private.moderation_cases where id=case_id for update;
  if not public.is_community_admin() and (
    target.campus_room_id is null or not interoom_private.campus_can_manage(target.campus_room_id)
    or target.author_id is not distinct from actor or target.reporter_id is not distinct from actor
  ) then raise exception 'You cannot review this report.' using errcode='42501'; end if;
  if target.id is null or target.version is distinct from expected_version then raise exception 'The report changed. Refresh and try again.' using errcode='40001'; end if;
  if decision in ('hide','restore') then
    if target.kind='dm' then raise exception 'Private message reports support review only.' using errcode='22023'; end if;
    hidden:=decision='hide';
    case target.kind
      when 'post' then update public.posts set moderated=hidden where id=target.target_id and moderated is distinct from hidden;
      when 'reply' then update public.replies set moderated=hidden where id=target.target_id and moderated is distinct from hidden;
      when 'message' then update public.messages set moderated=hidden where id=target.target_id and moderated is distinct from hidden;
    end case;
    if not found then raise exception 'Content was deleted or its visibility changed. Refresh the queue.' using errcode='40001'; end if;
    -- Retire unread alerts when content is hidden. Restoring it does not send new alerts.
    if hidden then
      update public.notifications set unavailable=true,read_at=coalesce(read_at,clock_timestamp())
        where (target.kind='post' and post_id=target.target_id) or (target.kind='reply' and reply_id=target.target_id);
    end if;
    if target.kind in ('post','message') then
      update public.room_activity set active=not hidden where entry_id=target.target_id and view=case target.kind when 'post' then 'posts' else 'chat' end;
    end if;
  end if;
  update interoom_private.moderation_cases c set status=case decision when 'dismiss' then 'dismissed' else 'resolved' end,
    version=c.version+1,reviewer_id=actor,reviewed_at=clock_timestamp(),review_note=trim(trust_review_report.review_note) where id=case_id;
  if target.kind='dm' then update interoom_private.dm_reports set status='reviewed' where id=case_id; end if;
  insert into interoom_private.trust_review_events(entity,entity_id,actor_id,action,note)
    values('report',case_id,actor,decision,trim(review_note));
end;
$$;

-- Campus discussions do not generate general-room activity or mention notifications.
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
      perform interoom_private.notice_mentions(new.author_id,new.body,new.post_id,new.id,owner_id);
    else
      perform interoom_private.notice_add(new.author_id,owner_id,'reaction','reaction:'||new.post_id::text||':'||new.author_id::text,new.post_id);
    end if;
  end if;
  return new;
end;
$$;

create function interoom_private.campus_reports(p_room text, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  admin boolean := public.is_community_admin();
begin
  if not interoom_private.campus_can_manage(p_room) then raise exception 'Campus moderation required.' using errcode = '42501'; end if;
  if page_number is null or page_number not between 0 and 10000 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(entries) order by (status = 'pending') desc, created_at desc, id)
    from (
      select c.id, c.kind, c.body_snapshot, c.reason, c.status, c.version, c.created_at,
        case c.kind when 'post' then p.moderated when 'reply' then r.moderated end as hidden,
        (admin or (c.author_id is distinct from actor and c.reporter_id is distinct from actor)) as may_review
      from interoom_private.moderation_cases c
      left join public.posts p on c.kind = 'post' and p.id = c.target_id
      left join public.replies r on c.kind = 'reply' and r.id = c.target_id
      where c.campus_room_id = p_room
      order by (c.status = 'pending') desc, c.created_at desc, c.id limit 25 offset page_number::bigint * 24
    ) entries
  ), '[]'::jsonb);
end;
$$;

create function public.campus_directory(p_institution uuid, search_text text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_directory($1, $2, $3);
$$;
create function public.campus_enable(p_institution uuid, p_description text) returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.campus_enable($1, $2);
$$;
create function public.campus_request_access(p_room text) returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.campus_request_access($1);
$$;
create function public.campus_members(p_room text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_members($1, $2);
$$;
create function public.campus_applications(p_room text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_applications($1, $2);
$$;
create function public.campus_review_access(p_room text, p_user uuid, p_version integer, p_action text) returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.campus_review_access($1, $2, $3, $4);
$$;
create function public.campus_pin_post(p_room text, p_post uuid, pinned boolean) returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.campus_pin_post($1, $2, $3);
$$;
create function public.campus_reports(p_room text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_reports($1, $2);
$$;

revoke all on function
  interoom_private.campus_is_approved(text), interoom_private.campus_room_access(text),
  interoom_private.campus_can_manage(text), interoom_private.campus_institution_changed(),
  interoom_private.campus_directory(uuid,text,integer), public.campus_directory(uuid,text,integer),
  interoom_private.campus_enable(uuid,text), public.campus_enable(uuid,text),
  interoom_private.campus_request_access(text), public.campus_request_access(text),
  interoom_private.campus_members(text,integer), public.campus_members(text,integer),
  interoom_private.campus_applications(text,integer), public.campus_applications(text,integer),
  interoom_private.campus_review_access(text,uuid,integer,text), public.campus_review_access(text,uuid,integer,text),
  interoom_private.campus_pin_post(text,uuid,boolean), public.campus_pin_post(text,uuid,boolean),
  interoom_private.campus_reports(text,integer), public.campus_reports(text,integer)
from public, anon, authenticated;
grant execute on function
  interoom_private.campus_is_approved(text), interoom_private.campus_room_access(text),
  interoom_private.campus_directory(uuid,text,integer), public.campus_directory(uuid,text,integer),
  interoom_private.campus_enable(uuid,text), public.campus_enable(uuid,text),
  interoom_private.campus_request_access(text), public.campus_request_access(text),
  interoom_private.campus_members(text,integer), public.campus_members(text,integer),
  interoom_private.campus_applications(text,integer), public.campus_applications(text,integer),
  interoom_private.campus_review_access(text,uuid,integer,text), public.campus_review_access(text,uuid,integer,text),
  interoom_private.campus_pin_post(text,uuid,boolean), public.campus_pin_post(text,uuid,boolean),
  interoom_private.campus_reports(text,integer), public.campus_reports(text,integer)
to authenticated;

commit;
