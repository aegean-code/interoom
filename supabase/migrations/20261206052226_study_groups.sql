begin;
set local lock_timeout = '5s';

create table interoom_private.study_groups (
  id uuid primary key default gen_random_uuid(),
  room_id text not null unique references public.rooms(id),
  owner_id uuid references auth.users(id) on delete set null,
  tags text[] not null,
  approval_required boolean not null,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  moderated boolean not null default false
);
create index study_groups_owner_idx on interoom_private.study_groups(owner_id, created_at);
create table interoom_private.study_group_members (
  group_id uuid not null references interoom_private.study_groups(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  approved boolean not null,
  requested_at timestamptz not null default clock_timestamp(),
  primary key (group_id, member_id)
);
create index study_group_members_by_user_idx on interoom_private.study_group_members(member_id, group_id);
create index study_group_requests_idx on interoom_private.study_group_members(group_id, requested_at) where not approved;

alter table interoom_private.study_groups enable row level security;
alter table interoom_private.study_group_members enable row level security;
revoke all on interoom_private.study_groups, interoom_private.study_group_members from public, anon, authenticated;

create function interoom_private.study_group_access_as(room text, member uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from interoom_private.study_groups g
    join interoom_private.study_group_members m on m.group_id = g.id and m.member_id = member and m.approved
    join auth.users u on u.id = m.member_id and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
    where g.room_id = room and g.archived_at is null and not g.moderated and g.owner_id is not null
      and not exists (select 1 from public.user_blocks b where
        (b.blocker_id = member and b.blocked_id = g.owner_id) or (b.blocker_id = g.owner_id and b.blocked_id = member))
  );
$$;

-- Study rooms use the existing reserved scoped-room prefix so feeds, chat,
-- recommendations, attribution, attachments and room activity keep applying
-- the same privacy boundaries. Campus approval logic applies to Campus only.
create or replace function interoom_private.campus_room_access(p_room text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when starts_with(p_room, 'campus-study-') then
    interoom_private.dm_is_member() and interoom_private.study_group_access_as(p_room, (select auth.uid()))
  else interoom_private.campus_is_approved(p_room) and exists (
    select 1 from public.room_memberships where room_id = p_room and user_id = (select auth.uid())
  ) end;
$$;

create function interoom_private.study_group_directory(
  target_group uuid, search_text text, own_groups boolean, page_number integer
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  query text := lower(btrim(coalesce(search_text, '')));
begin
  if char_length(query) > 120 or page_number is null or page_number not between 0 and 1000 or own_groups is null then
    raise exception 'Choose a valid search or page.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(g) order by g.name, g.id), '[]'::jsonb) from (
      select g.id, g.room_id, r.name, r.description, g.tags, g.approval_required,
        case when m.approved then 'joined' when m.member_id is not null then 'pending' end as membership,
        interoom_private.study_group_access_as(g.room_id, actor) as can_discuss,
        g.owner_id = actor as can_manage
      from interoom_private.study_groups g join public.rooms r on r.id = g.room_id
      left join interoom_private.study_group_members m on m.group_id = g.id and m.member_id = actor
      where g.archived_at is null and not g.moderated and g.owner_id is not null
        and (target_group is null or g.id = target_group)
        and (not own_groups or m.member_id is not null)
        and (not interoom_private.dm_blocked(g.owner_id) or (m.member_id is not null and (own_groups or target_group is not null)))
        and (query = '' or strpos(lower(concat_ws(' ', r.name, r.description, array_to_string(g.tags,' '))),query) > 0)
      order by r.name, g.id limit 25 offset 24 * page_number
    ) g
  );
end;
$$;

create function interoom_private.study_group_create(
  group_name text, description text, subject_tags text[], approval_required boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  new_group uuid := gen_random_uuid();
  new_room text := 'campus-study-' || new_group::text;
  tags text[];
begin
  if char_length(coalesce(btrim(group_name),'')) not between 3 and 80
    or char_length(coalesce(btrim(description),'')) not between 10 and 500
    or array_ndims(subject_tags) is distinct from 1 or cardinality(subject_tags) not between 1 and 6
    or approval_required is null then
    raise exception 'Check the group name, description and subject tags.' using errcode = '22023';
  end if;
  select array_agg(btrim(tag) order by position) into tags from unnest(subject_tags) with ordinality as input(tag, position);
  if exists (select 1 from unnest(tags) tag where tag is null or char_length(tag) not between 1 and 30)
    or (select count(distinct lower(tag)) from unnest(tags) tag) <> cardinality(tags) then
    raise exception 'Enter distinct tags, each 1–30 characters long.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('interoom-campus-rooms', 0));
  if (select count(*) from interoom_private.study_groups where owner_id = actor and archived_at is null) >= 10
    or (select count(*) from interoom_private.study_groups where owner_id = actor and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Group creation limit reached.' using errcode = 'P0001';
  end if;
  insert into public.rooms(id, name, description, position)
    select new_room, btrim(group_name), btrim(study_group_create.description), coalesce(max(r.position),0) + 1 from public.rooms r;
  insert into interoom_private.study_groups(id, room_id, owner_id, tags, approval_required)
    values (new_group, new_room, actor, tags, study_group_create.approval_required);
  insert into interoom_private.study_group_members(group_id, member_id, approved) values (new_group, actor, true);
  return new_group;
end;
$$;

alter table public.notifications add column study_group_room_id text references interoom_private.study_groups(room_id);
alter table public.notifications add constraint notifications_2_1_kind_check
  check(kind in ('dm','reply','reaction','mention','friend_request','friend_accepted','study_request','study_approved'));
alter table public.notifications drop constraint notifications_kind_check;
create index notifications_study_group_idx on public.notifications(study_group_room_id) where study_group_room_id is not null;

create function interoom_private.study_group_notice(
  recipient uuid, notice_kind text, target_room text, dedupe text, target_post uuid default null, target_reply uuid default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if recipient is null or not interoom_private.study_group_access_as(target_room, recipient) then return; end if;
  perform interoom_private.notice_add(auth.uid(), recipient, notice_kind, dedupe, target_post, target_reply);
  update public.notifications set study_group_room_id = target_room
    where recipient_id = recipient and event_key = dedupe and study_group_room_id is null;
end;
$$;

create policy study_notification_access on public.notifications as restrictive for select to authenticated
  using (study_group_room_id is null or (interoom_private.campus_room_access(study_group_room_id) and not interoom_private.dm_blocked(actor_id)));

create function interoom_private.study_group_membership(target_group uuid, join_group boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  target interoom_private.study_groups;
begin
  select * into target from interoom_private.study_groups g where g.id = target_group for update;
  if not found or join_group is null then raise exception 'Study group unavailable.' using errcode = '42501'; end if;
  if not join_group then
    if target.owner_id = actor then
      update interoom_private.study_groups set archived_at = coalesce(archived_at,clock_timestamp()) where id = target_group;
    end if;
    delete from interoom_private.study_group_members m where m.group_id = target_group and m.member_id = actor;
    return;
  end if;
  if target.archived_at is not null or target.moderated or target.owner_id is null or interoom_private.dm_blocked(target.owner_id) then
    raise exception 'Study group unavailable.' using errcode = '42501';
  end if;
  insert into interoom_private.study_group_members(group_id, member_id, approved)
    values(target_group, actor, not target.approval_required) on conflict do nothing;
  if found and target.approval_required then
    perform interoom_private.study_group_notice(target.owner_id, 'study_request', target.room_id,
      'study-request:' || target.id::text || ':' || actor::text);
  end if;
end;
$$;

create function interoom_private.study_group_requests(target_group uuid, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if page_number is null or page_number not between 0 and 1000 then raise exception 'Invalid page.' using errcode = '22023'; end if;
  if not exists (select 1 from interoom_private.study_groups g where g.id = target_group and g.owner_id = actor
    and interoom_private.study_group_access_as(g.room_id, actor)) then
    raise exception 'Only the group owner can review requests.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(m) order by m.requested_at, m.member_id), '[]'::jsonb) from (
      select m.member_id, m.requested_at, p.name, p.username
      from interoom_private.study_group_members m
      join public.profiles p on p.id = m.member_id
      join auth.users u on u.id = m.member_id and u.deleted_at is null and u.email_confirmed_at is not null
      where m.group_id = target_group and not m.approved and not interoom_private.dm_blocked(m.member_id)
      order by m.requested_at, m.member_id limit 25 offset 24 * page_number
    ) m
  );
end;
$$;

create function interoom_private.study_group_review(target_group uuid, applicant uuid, requested_at timestamptz, approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  target interoom_private.study_groups;
begin
  select * into target from interoom_private.study_groups g where g.id = target_group for update;
  if not found or target.owner_id is distinct from actor or applicant is null or applicant = actor
    or not interoom_private.study_group_access_as(target.room_id, actor)
    or (approve and interoom_private.dm_blocked(applicant)) or approve is null then
    raise exception 'You cannot review this membership.' using errcode = '42501';
  end if;

  if approve then
    update interoom_private.study_group_members m set approved = true
      where m.group_id = target_group and m.member_id = applicant and not m.approved
        and m.requested_at = study_group_review.requested_at;
    if not found then raise exception 'This request changed.' using errcode = '40001'; end if;
    perform interoom_private.study_group_notice(applicant, 'study_approved', target.room_id,
      'study-approved:' || target.id::text || ':' || applicant::text);
  else
    delete from interoom_private.study_group_members m
      where m.group_id = target_group and m.member_id = applicant and not m.approved
        and m.requested_at = study_group_review.requested_at;
    if not found then raise exception 'This request changed.' using errcode = '40001'; end if;
  end if;
end;
$$;

create function interoom_private.study_group_moderate_post(target_group uuid, target_post uuid, action text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  room text;
begin
  select g.room_id into room from interoom_private.study_groups g
    where g.id = target_group and g.owner_id = actor and interoom_private.study_group_access_as(g.room_id, actor)
    for update;
  if not found then raise exception 'Group moderation required.' using errcode = '42501'; end if;
  if action is null or action not in ('pin','unpin','hide') then raise exception 'Invalid action.' using errcode = '22023'; end if;

  update public.posts p set
    campus_pinned_at = case action when 'pin' then coalesce(p.campus_pinned_at,clock_timestamp()) else null end,
    moderated = action = 'hide'
    where p.room_id = room and p.id = target_post and not p.moderated;
  if not found then raise exception 'Discussion unavailable.' using errcode = '40001'; end if;
  if action = 'hide' then
    update public.notifications set unavailable = true, read_at = coalesce(read_at,clock_timestamp()) where post_id = target_post;
  end if;
end;
$$;

create function interoom_private.study_group_reply_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  post_author uuid;
  parent_author uuid;
  room text;
begin
  select p.author_id, p.room_id into post_author, room
    from public.posts p where p.id = new.post_id and not p.moderated and starts_with(p.room_id,'campus-study-');
  if not found then return new; end if;
  perform interoom_private.study_group_notice(post_author, 'reply', room, 'reply:' || new.id::text, new.post_id, new.id);
  if new.parent_reply_id is not null then
    select r.author_id into parent_author from public.replies r where r.id = new.parent_reply_id and not r.moderated;
    if parent_author <> post_author then
      perform interoom_private.study_group_notice(parent_author, 'reply', room, 'reply:' || new.id::text, new.post_id, new.id);
    end if;
  end if;
  return new;
end;
$$;
create trigger study_group_reply_notice after insert on public.replies for each row execute function interoom_private.study_group_reply_notice();

create function public.study_group_directory(target_group uuid default null, search_text text default '', own_groups boolean default false, page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$ select interoom_private.study_group_directory($1,$2,$3,$4); $$;
create function public.study_group_create(group_name text, description text, subject_tags text[], approval_required boolean)
returns uuid language sql security invoker set search_path = '' as $$ select interoom_private.study_group_create($1,$2,$3,$4); $$;
create function public.study_group_membership(target_group uuid, join_group boolean)
returns void language sql security invoker set search_path = '' as $$ select interoom_private.study_group_membership($1,$2); $$;
create function public.study_group_requests(target_group uuid, page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$ select interoom_private.study_group_requests($1,$2); $$;
create function public.study_group_review(target_group uuid, applicant uuid, requested_at timestamptz, approve boolean)
returns void language sql security invoker set search_path = '' as $$ select interoom_private.study_group_review($1,$2,$3,$4); $$;
create function public.study_group_moderate_post(target_group uuid, target_post uuid, action text)
returns void language sql security invoker set search_path = '' as $$ select interoom_private.study_group_moderate_post($1,$2,$3); $$;

do $$
declare signature regprocedure;
begin
  for signature in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','interoom_private') and p.proname in (
      'study_group_access_as','study_group_notice','study_group_reply_notice',
      'study_group_directory','study_group_create','study_group_membership',
      'study_group_requests','study_group_review','study_group_moderate_post'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', signature);
  end loop;
  for signature in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','interoom_private') and p.proname in (
      'study_group_directory','study_group_create','study_group_membership',
      'study_group_requests','study_group_review','study_group_moderate_post'
    )
  loop
    execute format('grant execute on function %s to authenticated', signature);
  end loop;
end;
$$;

create function interoom_private.study_group_can_report(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select interoom_private.dm_is_member() and exists (
    select 1 from interoom_private.study_groups g where g.id = target and g.owner_id <> (select auth.uid())
      and g.archived_at is null and not g.moderated and not interoom_private.dm_blocked(g.owner_id)
  );
$$;
revoke all on function interoom_private.study_group_can_report(uuid) from public, anon, authenticated;
grant execute on function interoom_private.study_group_can_report(uuid) to authenticated;

alter table public.reports add constraint reports_2_1_target_kind_check
  check (target_kind in ('post','reply','message','user','study_group'));
alter table public.reports drop constraint reports_target_kind_check;
alter table interoom_private.moderation_cases add constraint moderation_cases_2_1_kind_check
  check (kind in ('post','reply','message','dm','user','study_group'));
alter table interoom_private.moderation_cases drop constraint moderation_cases_kind_check;

create policy reports_study_group on public.reports for insert to authenticated with check (
  reporter_id = (select auth.uid()) and target_kind = 'study_group' and interoom_private.study_group_can_report(target_id)
);

create or replace function interoom_private.notice_inbox(page_number integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); result jsonb;
begin
  if page_number is null or page_number<0 or page_number>100000 then raise exception 'Invalid page' using errcode='22023'; end if;
  with mine as materialized (
    select n.* from public.notifications n where recipient_id=actor and not interoom_private.dm_blocked(n.actor_id)
      and (n.study_group_room_id is null or interoom_private.campus_room_access(n.study_group_room_id))
  ), items as (
    select n.id,n.kind,n.post_id,n.reply_id,n.conversation_id,n.updated_at,n.version,n.read_at,n.unavailable,p.name,p.username,p.id as actor_id,p.avatar_path,coalesce(n.study_group_room_id,post.room_id) as room_id
    from mine n join public.profiles p on p.id=n.actor_id left join public.posts post on post.id=n.post_id
    order by n.updated_at desc,n.id limit 30 offset page_number::bigint*30
  ) select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by i.updated_at desc,i.id) from items i),'[]'::jsonb),
    'unread_count',(select count(*) from mine where read_at is null and not unavailable),'total',(select count(*) from mine),
    'snapshot_at',statement_timestamp()) into result;
  return result;
end;
$$;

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
      when 'user' then target_author := new.target_id;
      when 'study_group' then
        select g.owner_id, concat_ws(E'\n',r.name,r.description,array_to_string(g.tags,', '))
          into target_author,snapshot from interoom_private.study_groups g join public.rooms r on r.id = g.room_id
          where g.id = new.target_id;
      when 'post' then
        select p.author_id, concat_ws(E'\n',p.body,array_to_string(poll.options,E'\n')),p.room_id
          into target_author,snapshot,reported_room from public.posts p left join public.post_polls poll on poll.post_id=p.id
          where p.id=new.target_id;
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
    if target.kind in ('dm','user') then raise exception 'Private message and member reports support review only.' using errcode='22023'; end if;
    hidden:=decision='hide';
    case target.kind
      when 'study_group' then update interoom_private.study_groups set moderated=hidden where id=target.target_id and moderated is distinct from hidden;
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

create or replace function interoom_private.trust_admin_queue(
  queue_kind text, status_filter text default 'pending', page_number integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  perform interoom_private.trust_require_admin();
  if queue_kind is null or queue_kind not in ('verification','report') or status_filter is null
    or (queue_kind = 'verification' and status_filter not in ('pending','approved','rejected','cancelled','revoked','all'))
    or (queue_kind = 'report' and status_filter not in ('pending','resolved','dismissed','all'))
    or page_number is null or page_number < 0 or page_number > 100000 then
    raise exception 'Invalid queue.' using errcode = '22023';
  end if;
  if queue_kind = 'verification' then
    with matching as materialized (
      select * from interoom_private.verification_requests where status_filter = 'all' or status = status_filter
    ), page as (
      select * from matching order by created_at, id limit 25 offset page_number::bigint * 25
    ), items as (
      select r.*, p.name, case when r.school_email_domain is null then u.email end as email,
        p.school as current_school, e.eligibility_criteria as school_email_eligibility_criteria,
        e.domain_version as school_email_domain_version,
        (select coalesce(jsonb_agg(to_jsonb(history) - 'entity' - 'entity_id' order by history.id), '[]'::jsonb)
          from interoom_private.trust_review_events history where entity = 'verification' and entity_id = r.id) as history
      from page r
      join public.profiles p on p.id = r.user_id
      join auth.users u on u.id = r.user_id
      left join lateral interoom_private.student_confirmed_school_email(r.user_id, r.id) e
        on e.domain = r.school_email_domain and e.verified_at = r.school_email_verified_at
        and e.fingerprint = r.school_email_fingerprint
    )
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(i) - 'school_email_fingerprint'
      order by i.created_at, i.id) from items i), '[]'::jsonb),
      'total', (select count(*) from matching)) into result;
  else
    with matching as materialized (select * from interoom_private.moderation_cases where status_filter='all' or status=status_filter),
    items as (select r.*,author.name as author_name,reporter.name as reporter_name,
      case r.kind when 'post' then p.id is not null when 'reply' then x.id is not null when 'message' then m.id is not null when 'study_group' then g.id is not null else false end as content_available,
      coalesce(p.moderated,x.moderated,m.moderated,g.moderated,false) as hidden,
      (select coalesce(jsonb_agg(to_jsonb(e)-'entity'-'entity_id' order by e.id),'[]'::jsonb) from interoom_private.trust_review_events e where entity='report' and entity_id=r.id) as history
      from matching r left join public.profiles author on author.id=r.author_id left join public.profiles reporter on reporter.id=r.reporter_id
      left join public.posts p on r.kind='post' and p.id=r.target_id left join public.replies x on r.kind='reply' and x.id=r.target_id
      left join public.messages m on r.kind='message' and m.id=r.target_id
      left join interoom_private.study_groups g on r.kind='study_group' and g.id=r.target_id
      order by r.created_at,r.id limit 25 offset page_number::bigint*25)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from items i),'[]'::jsonb),'total',(select count(*) from matching)) into result;
  end if;
  return result;
end;
$$;

commit;
