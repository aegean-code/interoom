begin;

-- Existing reactions have no observed creation time and count only toward Popular.
alter table public.reactions add column first_reacted_at timestamptz;
create table interoom_private.post_reaction_history (
  post_id uuid references public.posts(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete cascade,
  reacted_at timestamptz not null default now(),
  primary key (post_id, author_id)
);
alter table interoom_private.post_reaction_history enable row level security;
revoke all on interoom_private.post_reaction_history from public, anon, authenticated;
create index post_reaction_history_author_idx on interoom_private.post_reaction_history(author_id);

create function interoom_private.set_first_reacted_at() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into interoom_private.post_reaction_history(post_id, author_id)
    values (new.post_id, new.author_id) on conflict do nothing;
  select h.reacted_at into new.first_reacted_at from interoom_private.post_reaction_history h
    where h.post_id = new.post_id and h.author_id = new.author_id;
  return new;
end;
$$;
revoke all on function interoom_private.set_first_reacted_at() from public, anon, authenticated;
create trigger preserve_first_reaction before insert on public.reactions
  for each row execute function interoom_private.set_first_reacted_at();

create index posts_feed_order_idx on public.posts(created_at desc, id desc) where not moderated;
create index posts_room_feed_order_idx on public.posts(room_id, created_at desc, id desc) where not moderated;
create index replies_recent_engagement_idx on public.replies(created_at, post_id) where not moderated;
create index reactions_recent_engagement_idx on public.reactions(first_reacted_at, post_id)
  where first_reacted_at is not null;

create function public.feed_post_ids(
  filter_room text default null, scope text default 'recent', sort_order text default 'latest',
  page_number integer default 0
) returns uuid[]
language sql stable security invoker set search_path = '' as $$
  with scores as (
    select post_id, sum(score) as score from (
      select post_id, author_id, sum(weight) as score from (
        select r.post_id, r.author_id, case when sort_order = 'popular' then 2.0
          else 2.0 * power(0.5, extract(epoch from now() - min(r.created_at)) / 172800) end as weight
        from public.replies r join public.posts p on p.id = r.post_id and p.author_id <> r.author_id
        where not r.moderated and (filter_room is null or p.room_id = filter_room)
          and (sort_order = 'popular' or (sort_order = 'trending' and r.created_at >= now() - interval '7 days'))
        group by r.post_id, r.author_id
        union all
        select r.post_id, r.author_id, case when sort_order = 'popular' then 1.0
          else power(0.5, extract(epoch from now() - r.first_reacted_at) / 172800) end
        from public.reactions r join public.posts p on p.id = r.post_id and p.author_id <> r.author_id
        where (filter_room is null or p.room_id = filter_room)
          and (sort_order = 'popular' or (sort_order = 'trending' and r.first_reacted_at >= now() - interval '7 days'))
      ) signals group by post_id, author_id
    ) participants group by post_id
  )
  select array(select entries.id from (
    -- Separate Latest so it can stop at the date index without doing ranking work.
    (select p.id, p.created_at, p.campus_pinned_at, 0::numeric as score
      from public.posts p where sort_order = 'latest' and not p.moderated
        and (filter_room is null or p.room_id = filter_room)
        and case scope
          when 'joined' then exists (select 1 from public.room_memberships m where m.room_id = p.room_id)
          when 'saved' then exists (select 1 from public.post_bookmarks b where b.post_id = p.id)
          when 'recent' then not starts_with(p.room_id, 'campus-') or filter_room = p.room_id
          else false
        end)
    union all
    (select p.id, p.created_at, p.campus_pinned_at, scores.score
      from scores join public.posts p on p.id = scores.post_id
      where sort_order in ('popular', 'trending') and (filter_room is null or p.room_id = filter_room)
        and case scope
          when 'joined' then exists (select 1 from public.room_memberships m where m.room_id = p.room_id)
          when 'saved' then exists (select 1 from public.post_bookmarks b where b.post_id = p.id)
          when 'recent' then not starts_with(p.room_id, 'campus-') or filter_room = p.room_id
          else false
        end)
  ) entries
  order by case when filter_room like 'campus-%' then entries.campus_pinned_at end desc nulls last,
    entries.score desc, entries.created_at desc, entries.id desc
  limit 31 offset 30 * greatest(least(page_number, 1000), 0));
$$;

revoke all on function public.feed_post_ids(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.feed_post_ids(text, text, text, integer) to authenticated;

commit;
