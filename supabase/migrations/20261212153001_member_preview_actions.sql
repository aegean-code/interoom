begin;
set local lock_timeout = '5s';

-- A small, read-only profile for the member who clicked an author name.
-- Respect existing block/discoverability semantics and never surface private
-- Campus/Study Group discussions, school affiliation, or hidden optional details.
create or replace function interoom_private.member_mini_profile(target_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := interoom_private.dm_require_member();
  result jsonb;
begin
  if target_member is null or interoom_private.dm_blocked(target_member)
    or not interoom_private.profile_visible_to_member(target_member) then
    raise exception 'Member unavailable.' using errcode = '42501';
  end if;

  -- Match directory permissions. Only return this viewer's relationship.
  -- The actual mutations still perform block, rate and ownership checks.
  select jsonb_build_object(
    'badges', coalesce(interoom_private.member_badges(array[target_member])->(target_member::text), '[]'::jsonb),
    'relationship', case
      when p.id = viewer then 'self'
      when f.status = 'accepted' then 'friends'
      when f.status = 'pending' and f.requester_id = viewer then 'outgoing'
      when f.status = 'pending' then 'incoming'
      else 'none' end,
    'allow_requests', p.id <> viewer and coalesce(d.discoverable, true) and coalesce(d.allow_requests, true),
    'can_message', p.id <> viewer and (exists (
      select 1 from public.dm_conversations c
      where c.user_low = least(viewer, p.id) and c.user_high = greatest(viewer, p.id)
    ) or (coalesce(d.discoverable, true) and coalesce(pref.allow_new_conversations, true))),
    'id', p.id, 'name', p.name, 'username', p.username,
    'avatar_path', p.avatar_path, 'country', p.country,
    'bio', case when p.id = viewer or (d.show_optional_details and d.discoverable) then coalesce(d.bio, '') else null end,
    'interests', case when p.id = viewer or (d.show_optional_details and d.discoverable) then coalesce(d.interests, '') else null end,
    'reputation', coalesce(interoom_private.member_reputation(array[target_member])->(target_member::text), '{}'::jsonb),
    'recent_posts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', post.id, 'room_id', post.room_id, 'title', post.title,
        'excerpt', left(post.body, 120), 'created_at', post.created_at
      ) order by post.created_at desc, post.id desc)
      from (
        select id, room_id, title, body, created_at
        from public.posts
        where author_id = target_member and not moderated
          and room_id in ('general','study-lounge','university-careers','life-abroad','culture-exchange')
        order by created_at desc, id desc
        limit 3
      ) post
    ), '[]'::jsonb)
  ) into result
  from public.profiles p
  join auth.users u on u.id = p.id and u.deleted_at is null
    and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false)
  left join public.member_details d on d.user_id = p.id
  left join public.dm_preferences pref on pref.user_id = p.id
  left join public.friendships f on f.user_low = least(viewer, p.id) and f.user_high = greatest(viewer, p.id)
  where p.id = target_member;

  if result is null then
    raise exception 'Member unavailable.' using errcode = '42501';
  end if;
  return result;
end;
$$;

-- CREATE OR REPLACE retains the existing authenticated-only grants.
-- Restrictive policies are ANDed with the original permissions. Existing
-- reactions are untouched and can still be removed by their owners.
create policy "Prevent self reactions" on public.reactions
  as restrictive for insert to authenticated
  with check (exists (
    select 1 from public.posts p
    where p.id = reactions.post_id and p.author_id <> (select auth.uid())
  ));

commit;
