begin;

-- Keep pagination and card data in one statement, under the same visibility
-- snapshot. The Latest path can use the date indexes without ranking history.
create function public.post_feed_page(
  filter_room text default null, scope text default 'recent', sort_order text default 'latest',
  search_text text default null, page_number integer default 0, target_post uuid default null,
  before_at timestamptz default null, before_post uuid default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  ids uuid[];
begin
  if target_post is not null then
    select array(select p.id from public.posts p where p.id = target_post
      and (p.room_id = filter_room or (filter_room is null and not starts_with(p.room_id, 'campus-')))) into ids;
  elsif nullif(btrim(search_text), '') is not null then
    ids := public.search_post_ids(search_text, filter_room, scope, sort_order, page_number);
  elsif sort_order = 'latest' and not starts_with(coalesce(filter_room, ''), 'campus-') then
    select array(select p.id
      from public.posts p where not p.moderated
        and (filter_room is null or p.room_id = filter_room)
        and (before_at is null or (p.created_at, p.id) < (before_at, before_post))
        and case scope
          when 'joined' then exists (select 1 from public.room_memberships m where m.room_id = p.room_id)
          when 'saved' then exists (select 1 from public.post_bookmarks b where b.post_id = p.id)
          when 'recent' then not starts_with(p.room_id, 'campus-')
          else false
        end
      order by p.created_at desc, p.id desc
      limit 31 offset case when before_at is null then 30 * greatest(least(page_number, 1000), 0) else 0 end) into ids;
  else
    ids := public.feed_post_ids(filter_room, scope, sort_order, page_number);
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'room_id', p.room_id, 'author_id', p.author_id, 'title', p.title, 'body', p.body,
      'created_at', p.created_at, 'campus_pinned_at', p.campus_pinned_at,
      'replyCount', (select count(*) from public.replies r where r.post_id = p.id and not r.moderated),
      'reactionCount', (select count(*) from public.reactions r where r.post_id = p.id),
      'liked', exists(select 1 from public.reactions r where r.post_id = p.id and r.author_id = (select auth.uid())),
      'saved', exists(select 1 from public.post_bookmarks b where b.post_id = p.id),
      'profile', case when a.id is not null then jsonb_build_object(
        'name', a.name, 'username', a.username, 'country', a.country, 'avatar_path', a.avatar_path,
        'ambassadors', case when badge.user_id is not null then jsonb_build_object('school', badge.school) end,
        'student_verifications', case when verified.user_id is not null then jsonb_build_object('user_id', verified.user_id) end
      ) end,
      'post_images', coalesce((select jsonb_agg(jsonb_build_object('id', im.id, 'position', im.position) order by im.position)
        from public.post_images im where im.post_id = p.id), '[]'::jsonb)
    ) order by selected.position), '[]'::jsonb)
    from unnest(ids) with ordinality as selected(id, position)
    join public.posts p on p.id = selected.id
    left join public.profiles a on a.id = p.author_id
    left join public.ambassadors badge on badge.user_id = a.id
    left join public.student_verifications verified on verified.user_id = a.id
  );
end;
$$;
revoke all on function public.post_feed_page(text, text, text, text, integer, uuid, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.post_feed_page(text, text, text, text, integer, uuid, timestamptz, uuid)
  to authenticated;

commit;
