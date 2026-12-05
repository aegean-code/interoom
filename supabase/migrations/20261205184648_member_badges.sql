begin;

create table interoom_private.member_achievements (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  badge text not null check (badge in ('founding_member','community_contributor','early_supporter')),
  founding_slot integer unique check (founding_slot between 1 and 100),
  awarded_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  unique (user_id,badge),
  check ((badge='founding_member') = (founding_slot is not null)),
  check (badge <> 'founding_member' or revoked_at is null)
);
create table interoom_private.member_badge_policy (
  singleton boolean primary key default true check (singleton),
  early_cutoff date
);
insert into interoom_private.member_badge_policy default values;
create table interoom_private.member_badge_events (
  id bigint generated always as identity primary key,
  member_id uuid references auth.users(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  badge text not null,
  action text not null check (action in ('award','revoke','configure')),
  reason text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index member_badge_events_member on interoom_private.member_badge_events(member_id);
create index member_badge_events_actor on interoom_private.member_badge_events(actor_id);
alter table interoom_private.member_achievements enable row level security;
alter table interoom_private.member_badge_policy enable row level security;
alter table interoom_private.member_badge_events enable row level security;
revoke all on interoom_private.member_achievements,interoom_private.member_badge_policy,interoom_private.member_badge_events from public,anon,authenticated;

create function interoom_private.achievement_member_eligible(target uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(
    select 1 from auth.users u join public.profiles p on p.id=u.id
    where u.id=target and u.email_confirmed_at is not null and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (exists(select 1 from interoom_private.registration_exemptions e where e.user_id=u.id)
        or exists(select 1 from interoom_private.profile_institutions i where i.user_id=u.id))
  );
$$;

-- The original approval times decide the initial order. Future approvals
-- serialize slot assignment. Deleting an account never reopens its slot.
create function interoom_private.award_founding_badge(target uuid) returns void
language plpgsql set search_path = '' as $$
declare next_slot integer;
begin
  if not interoom_private.achievement_member_eligible(target) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('interoom-founding-badges',0));
  if exists(select 1 from interoom_private.member_achievements where user_id=target and badge='founding_member') then return; end if;
  select coalesce(max(founding_slot),0)+1 into next_slot from interoom_private.member_achievements;
  if next_slot > 100 then return; end if;
  insert into interoom_private.member_achievements(user_id,badge,founding_slot) values(target,'founding_member',next_slot);
  insert into interoom_private.member_badge_events(member_id,actor_id,badge,action,reason)
    values(target,auth.uid(),'founding_member','award','Eligible student verification.');
end;
$$;

create function interoom_private.award_founding_on_verification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is distinct from auth.uid() then
    perform interoom_private.award_founding_badge(new.user_id);
  end if;
  return new;
end;
$$;

lock table public.student_verifications in share row exclusive mode;
do $$
declare candidate uuid;
begin
  for candidate in select v.user_id from public.student_verifications v
    where interoom_private.achievement_member_eligible(v.user_id)
    order by v.verified_at,v.user_id limit 100
  loop perform interoom_private.award_founding_badge(candidate); end loop;
end;
$$;
create trigger award_founding_on_verification after insert or update on public.student_verifications
  for each row execute function interoom_private.award_founding_on_verification();

-- Existing role RPC and audit logging keep their current behavior for peers.
create function interoom_private.prevent_self_ambassador() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.user_id = (select auth.uid()) then
    raise exception 'An administrator cannot assign their own school ambassador role.' using errcode='42501';
  end if;
  return new;
end;
$$;
create trigger prevent_self_ambassador before insert or update on public.ambassadors
  for each row execute function interoom_private.prevent_self_ambassador();

create function interoom_private.badge_admin_overview(target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.trust_require_admin(); cutoff date;
begin
  select early_cutoff into cutoff from interoom_private.member_badge_policy;
  return jsonb_build_object(
    'cutoff',cutoff,
    'cutoff_locked',exists(select 1 from interoom_private.member_badge_events where badge='early_supporter' and action='award'),
    'founding_slots',(select count(*) from interoom_private.member_achievements where badge='founding_member'),
    'eligible',interoom_private.achievement_member_eligible(target) and target <> actor,
    'early_eligible',coalesce(cutoff is not null and (select u.created_at < (cutoff::timestamp at time zone 'UTC') from auth.users u where u.id=target),false),
    'badges',coalesce((select jsonb_agg(a.badge order by a.badge) from interoom_private.member_achievements a where a.user_id=target and a.revoked_at is null),'[]'::jsonb)
  );
end;
$$;

create function interoom_private.badge_set_cutoff(cutoff date) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.trust_require_admin();
begin
  perform 1 from interoom_private.member_badge_policy for update;
  if cutoff is null or cutoff > (now() at time zone 'UTC')::date
    or cutoff <= (select min(created_at) at time zone 'UTC' from auth.users)::date then
    raise exception 'Choose an exclusive UTC cutoff after the first registration and no later than today.' using errcode='22023';
  end if;
  if exists(select 1 from interoom_private.member_badge_events where badge='early_supporter' and action='award') then
    raise exception 'The Early Supporter cutoff is locked after the first award.' using errcode='40001';
  end if;
  update interoom_private.member_badge_policy set early_cutoff=cutoff where early_cutoff is distinct from cutoff;
  if found then
    insert into interoom_private.member_badge_events(actor_id,badge,action,reason)
      values(actor,'early_supporter','configure','Exclusive UTC registration cutoff: '||cutoff::text);
  end if;
end;
$$;

create function interoom_private.badge_admin_change(target uuid, badge_name text, award boolean, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.trust_require_admin(); cutoff date;
begin
  if target is null or target=actor then raise exception 'Choose another member.' using errcode='42501'; end if;
  if badge_name is null or badge_name not in ('community_contributor','early_supporter') or award is null
    or coalesce(char_length(btrim(reason)),0) not between 8 and 250 then
    raise exception 'Choose a manageable badge and enter an 8–250 character reason.' using errcode='22023';
  end if;
  if award and not interoom_private.achievement_member_eligible(target) then
    raise exception 'This account is not eligible for a member badge.' using errcode='22023';
  end if;
  if award and badge_name='early_supporter' then
    select early_cutoff into cutoff from interoom_private.member_badge_policy for share;
    if cutoff is null or not exists(select 1 from auth.users u where u.id=target and u.created_at < (cutoff::timestamp at time zone 'UTC')) then
      raise exception 'This member does not meet the configured Early Supporter cutoff.' using errcode='22023';
    end if;
  end if;
  if award then
    insert into interoom_private.member_achievements as a(user_id,badge) values(target,badge_name)
      on conflict(user_id,badge) do update set awarded_at=clock_timestamp(),revoked_at=null where a.revoked_at is not null;
  else
    update interoom_private.member_achievements a set revoked_at=clock_timestamp()
      where a.user_id=target and a.badge=badge_name and a.revoked_at is null;
  end if;
  if found then
    insert into interoom_private.member_badge_events(member_id,actor_id,badge,action,reason)
      values(target,actor,badge_name,case when award then 'award' else 'revoke' end,btrim(reason));
  end if;
end;
$$;

create function interoom_private.member_badges(targets uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform interoom_private.dm_require_member();
  if coalesce(cardinality(targets),0) > 64 then raise exception 'Too many members.' using errcode='22023'; end if;
  return coalesce((
    select jsonb_object_agg(p.id::text,to_jsonb(array_remove(array[
      case when exists(select 1 from public.student_verifications v where v.user_id=p.id) then 'verified_student' end,
      case when exists(select 1 from public.ambassadors a where a.user_id=p.id) then 'school_ambassador' end
    ] || array(select a.badge from interoom_private.member_achievements a where a.user_id=p.id and a.revoked_at is null order by a.badge),null)))
    from public.profiles p
    where p.id=any(targets) and not interoom_private.dm_blocked(p.id)
      and interoom_private.profile_visible_to_member(p.id)
  ),'{}'::jsonb);
end;
$$;

create function interoom_private.attach_author_badges(cards jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with badges as materialized (
    select case when jsonb_array_length(cards)>0 and interoom_private.dm_is_member() then interoom_private.member_badges(
      array(select distinct (c->>'author_id')::uuid from jsonb_array_elements(cards) c)
    ) else '{}'::jsonb end as by_author
  )
  select coalesce(jsonb_agg(c.card || jsonb_build_object('badges',coalesce(b.by_author->(c.card->>'author_id'),'[]'::jsonb))
    order by c.position),'[]'::jsonb)
  from badges b cross join jsonb_array_elements(cards) with ordinality c(card,position);
$$;

create function public.member_badges(targets uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$ select interoom_private.member_badges($1); $$;
create function public.badge_admin_overview(target uuid default null) returns jsonb
language sql stable security invoker set search_path = '' as $$ select interoom_private.badge_admin_overview($1); $$;
create function public.badge_set_cutoff(cutoff date) returns void
language sql security invoker set search_path = '' as $$ select interoom_private.badge_set_cutoff($1); $$;
create function public.badge_admin_change(target uuid, badge_name text, award boolean, reason text) returns void
language sql security invoker set search_path = '' as $$ select interoom_private.badge_admin_change($1,$2,$3,$4); $$;

create function public.post_feed_with_badges(
  filter_room text default null, scope text default 'recent', sort_order text default 'latest',
  search_text text default null, page_number integer default 0, target_post uuid default null,
  before_at timestamptz default null, before_post uuid default null
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.attach_author_badges(public.post_feed_page($1,$2,$3,$4,$5,$6,$7,$8));
$$;
create function public.post_thread_with_badges(target_post uuid,parent_comment uuid default null,
  newest_first boolean default false,page_number integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.attach_author_badges(public.post_thread($1,$2,$3,$4));
$$;

revoke all on function interoom_private.achievement_member_eligible(uuid),interoom_private.award_founding_badge(uuid),
  interoom_private.award_founding_on_verification(),interoom_private.prevent_self_ambassador()
  from public,anon,authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','interoom_private') and p.proname in ('member_badges','badge_admin_overview',
      'badge_set_cutoff','badge_admin_change','attach_author_badges','post_feed_with_badges','post_thread_with_badges')
  loop
    execute format('revoke all on function %s from public,anon,authenticated',f);
    execute format('grant execute on function %s to authenticated',f);
  end loop;
end;
$$;

commit;
