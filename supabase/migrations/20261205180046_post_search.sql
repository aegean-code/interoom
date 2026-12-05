begin;

alter table public.posts add column title text check (char_length(btrim(title)) between 1 and 120);
grant insert (title) on public.posts to authenticated;

create index posts_search_idx on public.posts using gin (
  (setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
   setweight(to_tsvector('simple', body), 'B'))
) where not moderated;
create index replies_search_idx on public.replies using gin (to_tsvector('simple', body)) where not moderated;

create policy post_author_not_blocked on public.posts as restrictive for select to authenticated
  using (not interoom_private.dm_blocked(author_id));
create policy reply_author_not_blocked on public.replies as restrictive for select to authenticated
  using (not interoom_private.dm_blocked(author_id));
create policy reaction_author_not_blocked on public.reactions as restrictive for select to authenticated
  using (not interoom_private.dm_blocked(author_id));

create function public.search_post_ids(
  search_text text, filter_room text default null, scope text default 'recent',
  sort_order text default 'relevance', page_number integer default 0
) returns uuid[]
language sql stable security invoker set search_path = '' as $$
  with input as (
    select to_tsquery('simple', string_agg(quote_literal(word) || ':*', ' & ' order by word)) as query
    from unnest(tsvector_to_array(to_tsvector('simple', left(search_text, 120)))) as words(word)
  ), matches as (
    select p.id, 2 + ts_rank(
      setweight(to_tsvector('simple', coalesce(p.title, '')), 'A') ||
      setweight(to_tsvector('simple', p.body), 'B'), input.query
    ) as rank
    from input cross join public.posts p
    where not p.moderated and (filter_room is null or p.room_id = filter_room)
      and (setweight(to_tsvector('simple', coalesce(p.title, '')), 'A') ||
           setweight(to_tsvector('simple', p.body), 'B')) @@ input.query
    union all
    select r.post_id, ts_rank(to_tsvector('simple', r.body), input.query)
    from input cross join public.replies r
    where not r.moderated and to_tsvector('simple', r.body) @@ input.query
  ), best as (
    select id, max(rank) as rank from matches group by id
  )
  select array(select p.id from best join public.posts p on p.id = best.id
    where (filter_room is null or p.room_id = filter_room)
      and case scope
        when 'joined' then exists (select 1 from public.room_memberships m where m.room_id = p.room_id)
        when 'saved' then exists (select 1 from public.post_bookmarks b where b.post_id = p.id)
        when 'recent' then not starts_with(p.room_id, 'campus-') or filter_room = p.room_id
        else false
      end
    order by case when sort_order = 'relevance' then best.rank end desc nulls last,
      p.created_at desc, p.id desc
    limit 31 offset 30 * greatest(least(page_number, 1000), 0));
$$;

revoke all on function public.search_post_ids(text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.search_post_ids(text, text, text, text, integer) to authenticated;

commit;
