begin;
set local lock_timeout = '5s';

alter table public.reports drop constraint reports_target_kind_check,
  add constraint reports_target_kind_check check (target_kind in ('post','reply','message','user'));
alter table interoom_private.moderation_cases drop constraint moderation_cases_kind_check,
  add constraint moderation_cases_kind_check check (kind in ('post','reply','message','dm','user'));

create policy reports_visible_member on public.reports for insert to authenticated with check (
  reporter_id = (select auth.uid())
  and target_kind = 'user' and target_id <> (select auth.uid())
  and (
    exists (select 1 from public.profiles where id = target_id)
    or exists (
      select 1 from public.friendships f
      where f.user_low = least((select auth.uid()), target_id)
        and f.user_high = greatest((select auth.uid()), target_id)
        and f.status in ('pending', 'accepted')
    )
  )
);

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
    if target.kind in ('dm','user') then raise exception 'Private message and member reports support review only.' using errcode='22023'; end if;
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

commit;
