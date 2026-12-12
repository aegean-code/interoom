begin;

-- Reputation reflects appreciation from other members, not how many times someone posts.
-- Private Campus / Study Group activity is excluded from publicly visible totals.
-- The original reactions table already allows only one reaction per student per post.
create function interoom_private.member_reputation(targets uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform interoom_private.dm_require_member();
  if targets is null or cardinality(targets) > 64 then
    raise exception 'Choose up to 64 members.' using errcode='22023';
  end if;

  return coalesce((
    select jsonb_object_agg(p.id::text,jsonb_build_object(
      'posts', (
        select count(*) from public.posts post
        where post.author_id = p.id and not post.moderated
          and not starts_with(post.room_id, 'campus-')
      ),
      'replies', (
        select count(*) from public.replies reply
        join public.posts parent on parent.id = reply.post_id
        where reply.author_id = p.id and not reply.moderated
          and not parent.moderated and not starts_with(parent.room_id, 'campus-')
      ),
      'reputation', (
        select 2 * count(distinct (reaction.post_id, reaction.author_id))
        from public.reactions reaction
        join public.posts post on post.id = reaction.post_id
        where post.author_id = p.id and reaction.author_id <> p.id
          and not post.moderated and not starts_with(post.room_id, 'campus-')
      )
    ))
    from public.profiles p
    where p.id=any(targets) and not interoom_private.dm_blocked(p.id)
      and interoom_private.profile_visible_to_member(p.id)
  ),'{}'::jsonb);
end;
$$;

create function public.member_reputation(targets uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.member_reputation($1);
$$;

revoke all on function public.member_reputation(uuid[]),
  interoom_private.member_reputation(uuid[]) from public,anon,authenticated;
grant execute on function public.member_reputation(uuid[]),
  interoom_private.member_reputation(uuid[]) to authenticated;

commit;
