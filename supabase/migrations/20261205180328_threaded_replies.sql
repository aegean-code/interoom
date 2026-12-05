begin;

alter table public.replies add column parent_reply_id uuid, add column edited_at timestamptz;
alter table public.replies add constraint replies_post_id_id_key unique (post_id, id);
alter table public.replies add constraint replies_parent_fkey foreign key (post_id, parent_reply_id)
  references public.replies(post_id, id) on delete set null (parent_reply_id);
create index replies_branch_order_idx on public.replies(post_id, parent_reply_id, created_at, id) where not moderated;

grant insert (parent_reply_id), update (body) on public.replies to authenticated;
-- Use an invoker trigger so the parent's SELECT policies apply without a
-- self-referential INSERT policy.
create function interoom_private.check_reply_parent() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.parent_reply_id is not null and not exists (
    select 1 from public.replies parent where parent.id = new.parent_reply_id and parent.post_id = new.post_id
  ) then raise exception 'Parent reply is unavailable.' using errcode = '42501'; end if;
  return new;
end;
$$;
revoke all on function interoom_private.check_reply_parent() from public, anon, authenticated;
create trigger check_reply_parent before insert on public.replies
  for each row execute function interoom_private.check_reply_parent();

create policy reply_author_edit on public.replies for update to authenticated
  using (author_id = (select auth.uid()) and not moderated)
  with check (author_id = (select auth.uid()) and not moderated);

create function interoom_private.stamp_reply_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.body is distinct from new.body then new.edited_at := now(); end if;
  return new;
end;
$$;
revoke all on function interoom_private.stamp_reply_edit() from public, anon, authenticated;
create trigger stamp_reply_edit before update of body on public.replies
  for each row execute function interoom_private.stamp_reply_edit();

create function public.post_thread(target_post uuid, parent_comment uuid default null,
  newest_first boolean default false, page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as materialized (
    select r.id, r.author_id, r.body, r.created_at, r.edited_at,
      row_number() over (order by case when newest_first then r.created_at end desc,
        case when not newest_first then r.created_at end asc, r.id) as position
    from public.replies r
    where r.post_id = target_post and not r.moderated
      and (case when parent_comment is null then r.parent_reply_id is null or not exists (
        select 1 from public.replies parent where parent.id = r.parent_reply_id
      ) else r.parent_reply_id = parent_comment and exists (
        select 1 from public.replies parent where parent.id = parent_comment and parent.post_id = target_post
      ) end)
    order by position
    limit 21 offset 20 * greatest(least(page_number, 1000), 0)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'author_id', r.author_id, 'body', r.body, 'created_at', r.created_at, 'edited_at', r.edited_at,
    'has_children', exists(select 1 from public.replies child where child.post_id = target_post and child.parent_reply_id = r.id and not child.moderated),
    'profile', case when p.id is not null then jsonb_build_object('name', p.name, 'username', p.username, 'country', p.country,
      'avatar_path', p.avatar_path,
      'ambassadors', case when a.user_id is not null then jsonb_build_object('school', a.school) end,
      'student_verifications', case when v.user_id is not null then jsonb_build_object('user_id', v.user_id) end
    ) end
  ) order by r.position), '[]'::jsonb)
  from page r left join public.profiles p on p.id = r.author_id
    left join public.ambassadors a on a.user_id = p.id
    left join public.student_verifications v on v.user_id = p.id;
$$;
revoke all on function public.post_thread(uuid, uuid, boolean, integer) from public, anon, authenticated;
grant execute on function public.post_thread(uuid, uuid, boolean, integer) to authenticated;

-- The existing reply trigger runs first and retains post-owner notices and mentions.
create function interoom_private.notice_parent_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
begin
  if new.parent_reply_id is null then return new; end if;
  select r.author_id into recipient from public.replies r join public.posts p on p.id = r.post_id
  where r.id = new.parent_reply_id and not r.moderated
    and r.author_id <> p.author_id and not starts_with(p.room_id, 'campus-');
  if recipient is not null and not exists (
    select 1 from public.notifications n where n.recipient_id = recipient and n.event_key = 'mention:' || new.id::text
  ) then
    perform interoom_private.notice_add(new.author_id, recipient, 'reply', 'reply:' || new.id::text, new.post_id, new.id);
  end if;
  return new;
end;
$$;
revoke all on function interoom_private.notice_parent_reply() from public, anon, authenticated;
create trigger notify_thread_parent after insert on public.replies
  for each row execute function interoom_private.notice_parent_reply();

commit;
