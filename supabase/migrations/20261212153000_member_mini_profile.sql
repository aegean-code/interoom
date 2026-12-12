begin;
set local lock_timeout = '5s';

-- A small, read-only profile for the member who clicked an author name.
-- Respect existing block/discoverability semantics and never surface private
-- Campus/Study Group discussions, school affiliation, or hidden optional details.
create function interoom_private.member_mini_profile(target_member uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer uuid := interoom_private.dm_require_member();
  result jsonb;
begin
  if target_member is null or interoom_private.dm_blocked(target_member)
    or not interoom_private.profile_visible_to_member(target_member) then
    raise exception 'Member unavailable.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'username', p.username,
    'avatar_path', p.avatar_path, 'country', p.country,
    'bio', case when p.id = viewer or coalesce(d.show_optional_details, true) then coalesce(d.bio, '') else null end,
    'interests', case when p.id = viewer or coalesce(d.show_optional_details, true) then coalesce(d.interests, '') else null end,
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
  where p.id = target_member;

  if result is null then
    raise exception 'Member unavailable.' using errcode = '42501';
  end if;
  return result;
end;
$$;

create function public.member_mini_profile(target_member uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.member_mini_profile($1);
$$;

revoke all on function public.member_mini_profile(uuid),
  interoom_private.member_mini_profile(uuid) from public, anon, authenticated;
grant execute on function public.member_mini_profile(uuid),
  interoom_private.member_mini_profile(uuid) to authenticated;

commit;
