begin;

set local lock_timeout = '5s';

-- Keep the minimum needed to deduplicate visits. The public RPC derives both
-- fields on the server and never returns a member's visit history.
create table interoom_private.analytics_visit_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  primary key (day, user_id)
);
create index analytics_visit_days_user_idx on interoom_private.analytics_visit_days (user_id);

create table interoom_private.analytics_tracking (
  singleton boolean primary key default true check (singleton),
  started_on date not null default (now() at time zone 'UTC')::date
);
insert into interoom_private.analytics_tracking default values;

create table interoom_private.analytics_friend_acceptances (
  day date primary key,
  total bigint not null check (total > 0)
);

alter table interoom_private.analytics_visit_days enable row level security;
alter table interoom_private.analytics_tracking enable row level security;
alter table interoom_private.analytics_friend_acceptances enable row level security;
revoke all on interoom_private.analytics_visit_days, interoom_private.analytics_tracking,
  interoom_private.analytics_friend_acceptances from public, anon, authenticated;

create function interoom_private.analytics_count_acceptance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into interoom_private.analytics_friend_acceptances as counts (day, total)
  values ((new.updated_at at time zone 'UTC')::date, 1)
  on conflict (day) do update set total = counts.total + 1;
  return new;
end;
$$;

create function interoom_private.record_member_activity() returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if not exists (
    select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null
      and u.deleted_at is null and not coalesce(u.is_anonymous, false)
  ) then
    raise exception 'Confirmed account required' using errcode = '42501';
  end if;

  insert into interoom_private.analytics_visit_days (user_id, day)
  values (actor, (now() at time zone 'UTC')::date)
  on conflict (day, user_id) do nothing;
end;
$$;

-- The existing per-user and per-room indexes do not serve global date ranges.
create index analytics_replies_created_idx on public.replies (created_at);
create index analytics_room_messages_created_idx on public.messages (created_at);
create index analytics_dm_messages_created_idx on public.dm_messages (created_at);
create index analytics_friend_requests_created_idx on interoom_private.friend_request_events (created_at);
create index analytics_verification_requests_created_idx on interoom_private.verification_requests (created_at);
create index analytics_friend_acceptance_notices_created_idx on public.notifications (created_at)
  where kind = 'friend_accepted';

create function interoom_private.admin_analytics(start_day date, end_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today_utc date := (now() at time zone 'UTC')::date;
  complete_day date;
  evidence_start date;
  evidence_from timestamptz;
  range_from timestamptz;
  range_until timestamptz;
  result jsonb;
begin
  perform interoom_private.trust_require_admin();

  if start_day is null or end_day is null or not isfinite(start_day) or not isfinite(end_day)
    or start_day < date '0001-01-01' or end_day < start_day or end_day > today_utc then
    raise exception 'Choose a valid date range through today' using errcode = '22023';
  end if;
  if end_day - start_day > 365 then
    raise exception 'Choose a date range of up to 366 days' using errcode = '22023';
  end if;

  complete_day := least(end_day, today_utc - 1);
  evidence_start := least(start_day, end_day - 29);
  evidence_from := evidence_start::timestamp at time zone 'UTC';
  range_from := start_day::timestamp at time zone 'UTC';
  range_until := (end_day + 1)::timestamp at time zone 'UTC';

  with accounts as materialized (
    select u.id, u.created_at, u.email_confirmed_at is not null as confirmed
    from auth.users u where u.deleted_at is null and not coalesce(u.is_anonymous, false)
  ), dates as (
    select start_day + offset_days as day
    from generate_series(0, end_day - start_day) as offset_days
  ), registrations as (
    select (a.created_at at time zone 'UTC')::date as day, count(*) as total
    from accounts a where a.created_at >= range_from and a.created_at < range_until group by 1
  ), post_events as (
    select p.author_id as user_id, (p.created_at at time zone 'UTC')::date as day
    from public.posts p where p.created_at >= evidence_from and p.created_at < range_until
  ), room_events as (
    select m.author_id as user_id, m.room_id, (m.created_at at time zone 'UTC')::date as day
    from public.messages m where m.created_at >= evidence_from and m.created_at < range_until
  ), dm_events as (
    select m.sender_id as user_id, m.conversation_id, (m.created_at at time zone 'UTC')::date as day
    from public.dm_messages m where m.created_at >= evidence_from and m.created_at < range_until
  ), friend_request_events as (
    select f.actor_id as user_id, (f.created_at at time zone 'UTC')::date as day
    from interoom_private.friend_request_events f where f.created_at >= evidence_from and f.created_at < range_until
  ), verification_events as (
    select v.user_id, (v.created_at at time zone 'UTC')::date as day
    from interoom_private.verification_requests v where v.created_at >= evidence_from and v.created_at < range_until
  ), activity_events as (
    select v.user_id, v.day from interoom_private.analytics_visit_days v where v.day between evidence_start and end_day
    union all select user_id, day from post_events
    union all select user_id, day from room_events
    union all select user_id, day from dm_events
    union all select user_id, day from friend_request_events
    union all select user_id, day from verification_events
    union all
    select r.author_id, (r.created_at at time zone 'UTC')::date
    from public.replies r where r.created_at >= evidence_from and r.created_at < range_until
    union all
    select n.actor_id, (n.created_at at time zone 'UTC')::date
    from public.notifications n
    where n.kind = 'friend_accepted' and n.created_at >= evidence_from and n.created_at < range_until
  ), active_days as materialized (
    select distinct e.user_id, e.day from activity_events e join accounts a on a.id = e.user_id and a.confirmed
  ), series_events as (
    select day, 'post' as kind from post_events
    union all select day, 'room_message' from room_events
    union all select day, 'private_message' from dm_events
    union all select day, 'friend_request' from friend_request_events
    union all select day, 'verification_request' from verification_events
    union all select day, 'active_user' from active_days
  ), series as (
    select day, count(*) filter (where kind = 'post') as posts,
      count(*) filter (where kind = 'room_message') as room_messages,
      count(*) filter (where kind = 'private_message') as private_messages,
      count(*) filter (where kind = 'friend_request') as friend_requests,
      count(*) filter (where kind = 'verification_request') as verification_requests,
      count(*) filter (where kind = 'active_user') as active_users
    from series_events where day >= start_day group by day
  ), cohort as (
    select a.id, (a.created_at at time zone 'UTC')::date as day
    from accounts a where a.created_at >= range_from
      and a.created_at < ((complete_day - 6)::timestamp at time zone 'UTC')
  ), country_counts as (
    select country.label, count(*) as members
    from public.profiles p join accounts a on a.id = p.id
    join interoom_private.social_globe_country_aliases country
      on country.alias = interoom_private.social_country_key(p.country)
    group by country.code, country.label
  ), country_display as (
    select label as country, members from country_counts where members >= 3
    union all
    select 'Other countries', sum(members)::bigint from country_counts where members < 3 having count(*) > 0
  ), room_rank as (
    select r.name, count(*) as messages from room_events m join public.rooms r on r.id = m.room_id
    where m.day >= start_day group by r.id, r.name order by messages desc, r.name, r.id limit 10
  )
  select jsonb_build_object(
    'tracking_start', (select started_on from interoom_private.analytics_tracking),
    'totals', jsonb_build_object(
      'registered_users', (select count(*) from accounts),
      'verified_students', (select count(*) from public.student_verifications v join accounts a on a.id = v.user_id),
      'posts', (select count(*) from public.posts),
      'pending_reports', (select count(*) from interoom_private.moderation_cases where status = 'pending'),
      'countries_represented', (select count(*) from country_counts)
    ),
    'activity', (
      select jsonb_build_object(
        'daily_active_users', count(distinct user_id) filter (where day = end_day),
        'weekly_active_users', count(distinct user_id) filter (where day >= end_day - 6),
        'monthly_active_users', count(distinct user_id) filter (where day >= end_day - 29),
        'active_conversations', (select count(distinct conversation_id) from dm_events where day >= start_day)
      ) from active_days
    ),
    'retention', jsonb_build_object(
      'eligible_users', (select count(*) from cohort),
      'returned_users', (select count(distinct c.id) from cohort c join active_days a
        on a.user_id = c.id and a.day between c.day + 1 and c.day + 7)
    ),
    'days', (
      select jsonb_agg(jsonb_build_object(
        'day', d.day, 'registrations', coalesce(r.total, 0), 'posts', coalesce(s.posts, 0),
        'private_messages', coalesce(s.private_messages, 0), 'room_messages', coalesce(s.room_messages, 0),
        'friend_requests', coalesce(s.friend_requests, 0), 'friend_acceptances', coalesce(f.total, 0),
        'verification_requests', coalesce(s.verification_requests, 0), 'active_users', coalesce(s.active_users, 0)
      ) order by d.day)
      from dates d left join registrations r using (day) left join series s using (day)
        left join interoom_private.analytics_friend_acceptances f using (day)
    ),
    'countries', (select coalesce(jsonb_agg(to_jsonb(c) order by c.members desc, c.country), '[]'::jsonb) from country_display c),
    'rooms', (select coalesce(jsonb_agg(to_jsonb(r) order by r.messages desc, r.name), '[]'::jsonb) from room_rank r)
  ) into result;
  return result;
end;
$$;

create function public.record_member_activity() returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.record_member_activity();
$$;

create function public.admin_analytics(start_day date, end_day date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.admin_analytics(start_day, end_day);
$$;

revoke all on function interoom_private.analytics_count_acceptance(),
  interoom_private.record_member_activity(), public.record_member_activity(),
  interoom_private.admin_analytics(date, date), public.admin_analytics(date, date) from public, anon, authenticated;
grant execute on function interoom_private.record_member_activity(), public.record_member_activity(),
  interoom_private.admin_analytics(date, date), public.admin_analytics(date, date) to authenticated;

comment on function public.admin_analytics(date, date) is
  'Admin-only aggregates. Dates are inclusive UTC days. Historical counts use records available in Interoom.';

-- Serialize the backfill and trigger installation with acceptance writes.
lock table public.friendships in share row exclusive mode;

-- Archived notices retain prior acceptances. A still-accepted relationship
-- also supplies an exact transition time if its notification was suppressed.
with accepted as (
  select f.updated_at as occurred_at
  from public.friendships f
  where f.status = 'accepted'
  union all
  select n.created_at
  from public.notifications n
  where n.kind = 'friend_accepted' and not exists (
    select 1 from public.friendships f
    where f.status = 'accepted' and f.requester_id = n.recipient_id
      and n.event_key = 'friend_accepted:' || f.id::text || ':' || f.version::text
  )
)
insert into interoom_private.analytics_friend_acceptances (day, total)
select (occurred_at at time zone 'UTC')::date, count(*)
from accepted group by 1;

create trigger analytics_friend_accepted after update of status on public.friendships
for each row when (old.status = 'pending' and new.status = 'accepted')
execute function interoom_private.analytics_count_acceptance();

commit;
