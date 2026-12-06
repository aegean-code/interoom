begin;

create table public.post_polls (
  post_id uuid primary key references public.posts(id) on delete cascade,
  options text[] not null check (cardinality(options) between 2 and 6),
  closes_at timestamptz not null
);
create table public.post_poll_votes (
  post_id uuid not null references public.post_polls(post_id) on delete cascade,
  voter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  choice integer not null check (choice between 1 and 6),
  primary key (post_id, voter_id)
);
create index post_poll_votes_voter_idx on public.post_poll_votes(voter_id);
create table public.post_poll_totals (
  post_id uuid primary key references public.post_polls(post_id) on delete cascade,
  counts integer[] not null
);

alter table public.post_polls enable row level security;
alter table public.post_poll_votes enable row level security;
alter table public.post_poll_totals enable row level security;
revoke all on public.post_polls, public.post_poll_votes, public.post_poll_totals from public, anon, authenticated;
grant select on public.post_polls, public.post_poll_votes, public.post_poll_totals to authenticated;
grant insert (post_id, choice), update (choice) on public.post_poll_votes to authenticated;

create policy poll_visible_parent on public.post_polls for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy poll_vote_read_own on public.post_poll_votes for select to authenticated
  using (voter_id = (select auth.uid()) and exists (select 1 from public.post_polls p where p.post_id = post_poll_votes.post_id));
create policy poll_vote_insert_own on public.post_poll_votes for insert to authenticated
  with check (voter_id = (select auth.uid()) and interoom_private.dm_is_member() and exists (
    select 1 from public.post_polls p where p.post_id = post_poll_votes.post_id
      and p.closes_at > clock_timestamp() and choice <= cardinality(p.options)
  ));
create policy poll_vote_update_own on public.post_poll_votes for update to authenticated
  using (voter_id = (select auth.uid()) and interoom_private.dm_is_member() and exists (
    select 1 from public.post_polls p where p.post_id = post_poll_votes.post_id and p.closes_at > clock_timestamp()
  ))
  with check (voter_id = (select auth.uid()) and exists (
    select 1 from public.post_polls p where p.post_id = post_poll_votes.post_id
      and p.closes_at > clock_timestamp() and choice <= cardinality(p.options)
  ));
create policy poll_totals_after_vote_or_close on public.post_poll_totals for select to authenticated
  using (exists (
    select 1 from public.post_polls p where p.post_id = post_poll_totals.post_id
      and (p.closes_at <= statement_timestamp() or exists (
        select 1 from public.post_poll_votes v where v.post_id = p.post_id and v.voter_id = (select auth.uid())
      ))
  ));

create function interoom_private.poll_update_counts() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target uuid := coalesce(new.post_id, old.post_id);
  removed integer := case when tg_op <> 'INSERT' then old.choice end;
  added integer := case when tg_op <> 'DELETE' then new.choice end;
begin
  if removed is distinct from added then
    -- A single row per poll keeps changes to both options atomic and avoids
    -- competing row locks when voters move in opposite directions.
    update public.post_poll_totals t set counts = (
      select array_agg(votes + case when position = added then 1 else 0 end
        - case when position = removed then 1 else 0 end order by position)
      from unnest(t.counts) with ordinality as options(votes, position)
    ) where t.post_id = target;
  end if;
  return null;
end;
$$;
create trigger poll_update_counts after insert or update or delete on public.post_poll_votes
  for each row execute function interoom_private.poll_update_counts();

create function interoom_private.publish_poll(
  request_id uuid, target_room text, title text, body text, image_ids uuid[],
  poll_options text[], duration_hours integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  options text[];
  post jsonb;
  published_id uuid;
  is_retry boolean;
begin
  if request_id is null or duration_hours is null or duration_hours not in (1, 24, 72, 168)
    or array_ndims(poll_options) is distinct from 1 or cardinality(poll_options) not between 2 and 6 then
    raise exception 'Choose 2–6 answers and a poll duration.' using errcode = '22023';
  end if;
  select array_agg(btrim(option) order by position) into options
    from unnest(poll_options) with ordinality as supplied(option, position);
  if exists (select 1 from unnest(options) as option where option is null or char_length(option) not between 1 and 100)
    or (select count(distinct lower(option)) from unnest(options) as option) <> cardinality(options) then
    raise exception 'Each answer must be different and 1–100 characters long.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('publish-post:' || actor::text, 0));
  select exists (select 1 from interoom_private.post_publish_requests r
    where r.author_id = actor and r.request_id = publish_poll.request_id) into is_retry;
  post := interoom_private.publish_post($1, $2, $3, $4, $5);
  published_id := (post->>'id')::uuid;
  if is_retry then
    if exists (select 1 from public.posts p where p.id = published_id) and not exists (
      select 1 from public.post_polls p where p.post_id = published_id
    ) then
      raise exception 'This request already published a discussion.' using errcode = '22023';
    end if;
    return post;
  end if;
  insert into public.post_polls values (published_id, options, clock_timestamp() + make_interval(hours => duration_hours));
  insert into public.post_poll_totals values (published_id, array_fill(0, array[cardinality(options)]));
  return post;
end;
$$;

create function public.publish_poll(
  request_id uuid, target_room text, title text, body text, image_ids uuid[],
  poll_options text[], duration_hours integer
) returns jsonb language sql security invoker set search_path = '' as $$
  select interoom_private.publish_poll($1, $2, $3, $4, $5, $6, $7);
$$;
create function public.post_poll_state(target_post uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('options', p.options, 'closes_at', p.closes_at,
    'closed', p.closes_at <= statement_timestamp(), 'choice', v.choice, 'counts', t.counts)
  from public.post_polls p
  left join public.post_poll_totals t using (post_id)
  left join public.post_poll_votes v on v.post_id = p.post_id and v.voter_id = (select auth.uid())
  where p.post_id = target_post;
$$;
create function public.vote_on_post_poll(target_post uuid, selected_option integer) returns jsonb
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.post_poll_votes(post_id, choice) values (target_post, selected_option)
    on conflict (post_id, voter_id) do update set choice = excluded.choice;
  return public.post_poll_state(target_post);
end;
$$;

-- Enrich the existing paginated feed without changing its signature or
-- introducing one request per post. Underlying polls, votes and totals use RLS.
create or replace function public.post_feed_with_badges(
  filter_room text default null, scope text default 'recent', sort_order text default 'latest',
  search_text text default null, page_number integer default 0, target_post uuid default null,
  before_at timestamptz default null, before_post uuid default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(
    case when poll.state is not null then card.value || jsonb_build_object('poll', poll.state) else card.value end
    order by card.position), '[]'::jsonb)
  from jsonb_array_elements(interoom_private.attach_author_badges(public.post_feed_page($1,$2,$3,$4,$5,$6,$7,$8)))
    with ordinality as card(value, position)
  cross join lateral (select public.post_poll_state((card.value->>'id')::uuid) as state offset 0) as poll;
$$;

revoke all on function interoom_private.poll_update_counts(),
  interoom_private.publish_poll(uuid,text,text,text,uuid[],text[],integer),
  public.publish_poll(uuid,text,text,text,uuid[],text[],integer),
  public.post_poll_state(uuid), public.vote_on_post_poll(uuid,integer) from public, anon, authenticated;
grant execute on function interoom_private.publish_poll(uuid,text,text,text,uuid[],text[],integer),
  public.publish_poll(uuid,text,text,text,uuid[],text[],integer),
  public.post_poll_state(uuid), public.vote_on_post_poll(uuid,integer) to authenticated;

commit;
