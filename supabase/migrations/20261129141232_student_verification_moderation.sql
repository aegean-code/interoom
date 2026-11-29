begin;

-- A badge records a human review. Email confirmation alone never grants one.
create table public.student_verifications (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  school text not null,
  verified_at timestamptz not null default clock_timestamp()
);
alter table public.student_verifications enable row level security;
revoke all on public.student_verifications from public,anon,authenticated;
grant select on public.student_verifications to authenticated;
create policy student_badges_members on public.student_verifications for select to authenticated using (true);

create table interoom_private.verification_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  school text not null,
  school_website text not null default '',
  explanation text not null,
  status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled','revoked')),
  version integer not null default 1,
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewer_id uuid references auth.users(id) on delete set null,
  review_note text
);
create unique index verification_one_pending on interoom_private.verification_requests(user_id) where status='pending';
create index verification_owner_recent on interoom_private.verification_requests(user_id,created_at desc);
create index verification_queue on interoom_private.verification_requests(status,created_at,id);
create index verification_reviewer on interoom_private.verification_requests(reviewer_id);

-- Reports remain private, including the snapshot of the particular reported DM.
-- Moderators get no additional access to conversations or unreported messages.
create table interoom_private.moderation_cases (
  id uuid primary key,
  kind text not null check(kind in ('post','reply','message','dm')),
  target_id uuid not null,
  reporter_id uuid references public.profiles(id) on delete set null,
  author_id uuid references public.profiles(id) on delete set null,
  body_snapshot text,
  reason text not null,
  status text not null default 'pending' check(status in ('pending','resolved','dismissed')),
  version integer not null default 1,
  created_at timestamptz not null,
  reviewed_at timestamptz,
  reviewer_id uuid references auth.users(id) on delete set null,
  review_note text
);
create index moderation_queue on interoom_private.moderation_cases(status,created_at,id);
create index moderation_reporter on interoom_private.moderation_cases(reporter_id,created_at);
create index moderation_author on interoom_private.moderation_cases(author_id);
create index moderation_reviewer on interoom_private.moderation_cases(reviewer_id);
create table interoom_private.trust_review_events (
  id bigint generated always as identity primary key,
  entity text not null check(entity in ('verification','report')),
  entity_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  note text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index trust_events_entity on interoom_private.trust_review_events(entity,entity_id,id);
create index trust_events_actor on interoom_private.trust_review_events(actor_id);
alter table interoom_private.verification_requests enable row level security;
alter table interoom_private.moderation_cases enable row level security;
alter table interoom_private.trust_review_events enable row level security;
revoke all on interoom_private.verification_requests,interoom_private.moderation_cases,interoom_private.trust_review_events from public,anon,authenticated;
revoke all on sequence interoom_private.trust_review_events_id_seq from public,anon,authenticated;

create function interoom_private.trust_require_admin() returns uuid
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member();
begin
  if not public.is_community_admin() then raise exception 'Admin access required' using errcode='42501'; end if;
  return actor;
end;
$$;

create function interoom_private.student_verification_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member();
begin
  return jsonb_build_object('school',(select school from public.profiles where id=actor),
    'badge',(select to_jsonb(v)-'user_id' from public.student_verifications v where user_id=actor),
    'request',(select to_jsonb(r)-'user_id'-'reviewer_id' from interoom_private.verification_requests r where user_id=actor order by created_at desc,id limit 1));
end;
$$;

create function interoom_private.student_request_verification(school_website text,explanation text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); school_name text; request_id uuid;
begin
  -- Lock the profile first in every verification mutation, including school edits.
  select trim(school) into school_name from public.profiles where id=actor for update;
  if char_length(school_name)<2 or school_website is null or char_length(school_website)>240
    or (school_website<>'' and school_website !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?(/[^[:space:]]*)?$')
    or explanation is null or char_length(trim(explanation)) not between 20 and 1000 then
    raise exception 'Add your school and a 20–1000 character explanation. Use a valid HTTPS school website.' using errcode='22023'; end if;
  if exists(select 1 from public.student_verifications where user_id=actor)
    or exists(select 1 from interoom_private.verification_requests where user_id=actor and status='pending') then
    raise exception 'You already have a badge or a pending request.' using errcode='22023'; end if;
  if (select count(*) from interoom_private.verification_requests where user_id=actor and created_at>clock_timestamp()-interval '1 day')>=3 then
    raise exception 'Please wait before submitting another request.' using errcode='P0001'; end if;
  insert into interoom_private.verification_requests(user_id,school,school_website,explanation)
    values(actor,school_name,trim(school_website),trim(explanation)) returning id into request_id;
  return request_id;
end;
$$;

create function interoom_private.student_cancel_verification(request_id uuid,expected_version integer) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member();
begin
  perform 1 from public.profiles where id=actor for update;
  update interoom_private.verification_requests set status='cancelled',version=version+1
    where id=request_id and user_id=actor and status='pending' and version=expected_version;
  if not found then raise exception 'The request changed. Refresh and try again.' using errcode='40001'; end if;
  insert into interoom_private.trust_review_events(entity,entity_id,actor_id,action,note)
    values('verification',request_id,actor,'cancel','Cancelled by the member.');
end;
$$;

create function interoom_private.student_review_verification(request_id uuid,expected_version integer,decision text,review_note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.trust_require_admin(); target interoom_private.verification_requests; current_school text; target_user uuid;
begin
  if decision is null or decision not in ('approve','reject','revoke') or review_note is null or char_length(trim(review_note)) not between 5 and 1000 then
    raise exception 'Choose a decision and add a 5–1000 character review note.' using errcode='22023'; end if;
  select user_id into target_user from interoom_private.verification_requests where id=request_id;
  if target_user=actor then raise exception 'Another admin must review your verification.' using errcode='42501'; end if;
  select trim(school) into current_school from public.profiles where id=target_user for update;
  select * into target from interoom_private.verification_requests where id=request_id for update;
  if not found or target.version is distinct from expected_version then raise exception 'The request changed. Refresh and try again.' using errcode='40001'; end if;
  if (decision in ('approve','reject') and target.status<>'pending') or (decision='revoke' and target.status<>'approved') then
    raise exception 'This decision is no longer available.' using errcode='22023'; end if;
  if decision='approve' then
    if current_school is distinct from target.school or not exists(select 1 from auth.users where id=target.user_id and email_confirmed_at is not null and deleted_at is null and not coalesce(is_anonymous,false)) then
      raise exception 'The member’s school or account changed. Ask for a new request.' using errcode='22023'; end if;
    insert into public.student_verifications(user_id,school) values(target.user_id,target.school);
  elsif decision='revoke' then delete from public.student_verifications where user_id=target.user_id;
  end if;
  update interoom_private.verification_requests r set status=case decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'revoked' end,
    version=r.version+1,reviewer_id=actor,reviewed_at=clock_timestamp(),review_note=trim(student_review_verification.review_note) where id=request_id;
  insert into interoom_private.trust_review_events(entity,entity_id,actor_id,action,note)
    values('verification',request_id,actor,decision,trim(review_note));
end;
$$;

create function interoom_private.student_school_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare request_id uuid;
begin
  if trim(new.school) is not distinct from trim(old.school) then return new; end if;
  delete from public.student_verifications where user_id=new.id;
  for request_id in update interoom_private.verification_requests set
      status=case when status='approved' then 'revoked' else 'cancelled' end,version=version+1,
      review_note='Your school changed. Submit a new request for your current school.',reviewed_at=clock_timestamp(),reviewer_id=null
      where user_id=new.id and status in ('pending','approved') returning id
  loop
    insert into interoom_private.trust_review_events(entity,entity_id,actor_id,action,note)
      values('verification',request_id,auth.uid(),'school_changed','School changed; a new review is required.');
  end loop;
  return new;
end;
$$;
create trigger student_school_changed after update of school on public.profiles for each row execute function interoom_private.student_school_changed();

-- Reversible moderation: original content is retained, and clients cannot set these flags.
alter table public.posts add column moderated boolean not null default false;
alter table public.replies add column moderated boolean not null default false;
alter table public.messages add column moderated boolean not null default false;
alter policy "Members can read posts" on public.posts using (not moderated);
alter policy "Members can read replies" on public.replies using (not moderated and exists(select 1 from public.posts p where p.id=post_id));
alter policy "Members can read reactions" on public.reactions using (exists(select 1 from public.posts p where p.id=post_id));
alter policy "Members can read room chat" on public.messages using (not moderated);
alter policy "Members create their own replies" on public.replies with check (author_id=(select auth.uid()) and exists(select 1 from public.posts p where p.id=post_id));
alter policy "Members add their own reactions" on public.reactions with check (author_id=(select auth.uid()) and exists(select 1 from public.posts p where p.id=post_id));

insert into interoom_private.moderation_cases(id,kind,target_id,reporter_id,author_id,body_snapshot,reason,created_at)
  select r.id,r.target_kind,r.target_id,r.reporter_id,coalesce(p.author_id,x.author_id,m.author_id),coalesce(p.body,x.body,m.body),r.reason,r.created_at
  from public.reports r left join public.posts p on r.target_kind='post' and p.id=r.target_id
  left join public.replies x on r.target_kind='reply' and x.id=r.target_id
  left join public.messages m on r.target_kind='message' and m.id=r.target_id;
insert into interoom_private.moderation_cases(id,kind,target_id,reporter_id,author_id,body_snapshot,reason,created_at,status)
  select id,'dm',message_id,reporter_id,reported_user_id,message_snapshot,reason,created_at,case when status='reviewed' then 'resolved' else 'pending' end
  from interoom_private.dm_reports;

create function interoom_private.trust_capture_report() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); target_author uuid; snapshot text;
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
      when 'post' then select author_id,body into target_author,snapshot from public.posts where id=new.target_id;
      when 'reply' then select author_id,body into target_author,snapshot from public.replies where id=new.target_id;
      when 'message' then select author_id,body into target_author,snapshot from public.messages where id=new.target_id;
    end case;
    insert into interoom_private.moderation_cases(id,kind,target_id,reporter_id,author_id,body_snapshot,reason,created_at)
      values(new.id,new.target_kind,new.target_id,actor,target_author,snapshot,new.reason,new.created_at);
  end if;
  return new;
end;
$$;
create trigger trust_capture_report after insert on public.reports for each row execute function interoom_private.trust_capture_report();
create trigger trust_capture_dm_report after insert on interoom_private.dm_reports for each row execute function interoom_private.trust_capture_report();

create function interoom_private.trust_review_report(case_id uuid,expected_version integer,decision text,review_note text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=interoom_private.trust_require_admin(); target interoom_private.moderation_cases; hidden boolean;
begin
  if decision is null or decision not in ('resolve','dismiss','hide','restore') or review_note is null or char_length(trim(review_note)) not between 5 and 1000 then
    raise exception 'Choose a decision and add a 5–1000 character review note.' using errcode='22023'; end if;
  select * into target from interoom_private.moderation_cases where id=case_id for update;
  if not found or target.version is distinct from expected_version then raise exception 'The report changed. Refresh and try again.' using errcode='40001'; end if;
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

create function interoom_private.trust_admin_queue(queue_kind text,status_filter text default 'pending',page_number integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=interoom_private.trust_require_admin(); result jsonb;
begin
  if queue_kind is null or queue_kind not in ('verification','report') or status_filter is null
    or (queue_kind='verification' and status_filter not in ('pending','approved','rejected','cancelled','revoked','all'))
    or (queue_kind='report' and status_filter not in ('pending','resolved','dismissed','all'))
    or page_number is null or page_number<0 or page_number>100000 then raise exception 'Invalid queue.' using errcode='22023'; end if;
  if queue_kind='verification' then
    with matching as materialized (select * from interoom_private.verification_requests where status_filter='all' or status=status_filter),
    items as (select r.*,p.name,u.email,p.school as current_school,
      (select coalesce(jsonb_agg(to_jsonb(e)-'entity'-'entity_id' order by e.id),'[]'::jsonb) from interoom_private.trust_review_events e where entity='verification' and entity_id=r.id) as history
      from matching r join public.profiles p on p.id=r.user_id join auth.users u on u.id=r.user_id
      order by r.created_at,r.id limit 25 offset page_number::bigint*25)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from items i),'[]'::jsonb),'total',(select count(*) from matching)) into result;
  else
    with matching as materialized (select * from interoom_private.moderation_cases where status_filter='all' or status=status_filter),
    items as (select r.*,author.name as author_name,reporter.name as reporter_name,
      case r.kind when 'post' then p.id is not null when 'reply' then x.id is not null when 'message' then m.id is not null else false end as content_available,
      coalesce(p.moderated,x.moderated,m.moderated,false) as hidden,
      (select coalesce(jsonb_agg(to_jsonb(e)-'entity'-'entity_id' order by e.id),'[]'::jsonb) from interoom_private.trust_review_events e where entity='report' and entity_id=r.id) as history
      from matching r left join public.profiles author on author.id=r.author_id left join public.profiles reporter on reporter.id=r.reporter_id
      left join public.posts p on r.kind='post' and p.id=r.target_id left join public.replies x on r.kind='reply' and x.id=r.target_id
      left join public.messages m on r.kind='message' and m.id=r.target_id
      order by r.created_at,r.id limit 25 offset page_number::bigint*25)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from items i),'[]'::jsonb),'total',(select count(*) from matching)) into result;
  end if;
  return result;
end;
$$;

create function public.student_verification_status() returns jsonb language sql stable security invoker set search_path='' as $$ select interoom_private.student_verification_status(); $$;
create function public.student_request_verification(school_website text,explanation text) returns uuid language sql security invoker set search_path='' as $$ select interoom_private.student_request_verification(school_website,explanation); $$;
create function public.student_cancel_verification(request_id uuid,expected_version integer) returns void language sql security invoker set search_path='' as $$ select interoom_private.student_cancel_verification(request_id,expected_version); $$;
create function public.student_review_verification(request_id uuid,expected_version integer,decision text,review_note text) returns void language sql security invoker set search_path='' as $$ select interoom_private.student_review_verification(request_id,expected_version,decision,review_note); $$;
create function public.trust_admin_queue(queue_kind text,status_filter text default 'pending',page_number integer default 0) returns jsonb language sql stable security invoker set search_path='' as $$ select interoom_private.trust_admin_queue(queue_kind,status_filter,page_number); $$;
create function public.trust_review_report(case_id uuid,expected_version integer,decision text,review_note text) returns void language sql security invoker set search_path='' as $$ select interoom_private.trust_review_report(case_id,expected_version,decision,review_note); $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as signature,p.proname,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','interoom_private') and (p.proname like 'student\_%' escape '\' or p.proname like 'trust\_%' escape '\')
  loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    if f.proname in ('student_verification_status','student_request_verification','student_cancel_verification','student_review_verification','trust_admin_queue','trust_review_report') then
      execute format('grant execute on function %s to authenticated',f.signature);
    end if;
  end loop;
end $$;

create or replace function interoom_private.social_directory(search_text text default '',section text default 'discover',page_number integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=interoom_private.dm_require_member(); term text:=lower(trim(search_text)); result jsonb;
begin
  if term is null or char_length(term)>80 or section is null or section not in ('discover','friends','requests')
    or page_number is null or page_number<0 or page_number>100000 then
    raise exception 'Invalid search.' using errcode='22023'; end if;
  with visible as materialized (
    select p.id,p.name,p.avatar_path,p.username,p.country,p.school,(select school from public.student_verifications v where v.user_id=p.id) as verified_school,coalesce(d.bio,'') as bio,
      coalesce(d.interests,'') as interests,coalesce(d.languages,'') as languages,
      coalesce(d.discoverable,true) as discoverable,coalesce(d.allow_requests,true) as allow_requests,
      (coalesce(pref.allow_new_conversations,true) or exists(select 1 from public.dm_conversations c
        where c.user_low=least(actor,p.id) and c.user_high=greatest(actor,p.id))) as can_message,
      case when f.status='accepted' then 'friends' when f.status='pending' then
        case when f.requester_id=actor then 'outgoing' else 'incoming' end else 'none' end as relationship
    from public.profiles p join auth.users u on u.id=p.id
    left join public.member_details d on d.user_id=p.id
    left join public.dm_preferences pref on pref.user_id=p.id
    left join public.friendships f on f.user_low=least(actor,p.id) and f.user_high=greatest(actor,p.id)
    where p.id<>actor and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and not interoom_private.dm_blocked(p.id)
      and (coalesce(d.discoverable,true) or f.status in ('pending','accepted'))
  ), filtered as (
    select * from visible where
      ((section='discover' and discoverable) or (section='friends' and relationship='friends') or (section='requests' and relationship in ('incoming','outgoing')))
      and (term='' or strpos(lower(concat_ws(' ',name,username,country,school,interests,languages)),ltrim(term,'@'))>0)
  ), items as (
    select id,name,avatar_path,username,country,school,verified_school,bio,interests,languages,allow_requests,can_message,relationship
    from filtered order by case when relationship='incoming' then 0 else 1 end,lower(name),id limit 24 offset page_number::bigint*24
  ) select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by case when relationship='incoming' then 0 else 1 end,lower(name),id) from items i),'[]'::jsonb),
      'total',(select count(*) from filtered),'incoming_count',(select count(*) from visible where relationship='incoming'),
      'friends_count',(select count(*) from visible where relationship='friends'),
      'own',coalesce((select to_jsonb(d)-'user_id' from public.member_details d where user_id=actor),
        jsonb_build_object('bio','','interests','','languages','','discoverable',true,'allow_requests',true)) || jsonb_build_object('avatar_path',(select avatar_path from public.profiles where id=actor))) into result;
  return result;
end;
$$;


commit;
