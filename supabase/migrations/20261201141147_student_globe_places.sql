begin;

create table interoom_private.social_globe_cities (
  id integer primary key check (id > 0),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  label text not null check (trim(label) <> ''),
  region text not null default '',
  longitude double precision not null check (longitude between -180 and 180),
  latitude double precision not null check (latitude between -90 and 90)
);

create table interoom_private.social_globe_selections (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  city_id integer not null references interoom_private.social_globe_cities(id) on delete cascade,
  share_school boolean not null default false
);

create index social_globe_cities_country_idx on interoom_private.social_globe_cities (country_code, label, id);
create index social_globe_selections_city_idx on interoom_private.social_globe_selections (city_id);
alter table interoom_private.social_globe_cities enable row level security;
alter table interoom_private.social_globe_selections enable row level security;

-- Keep placement interpretation consistent even if a saved country changes.
create view interoom_private.social_globe_placements with (security_invoker = true) as
select s.user_id, c.id as city_id, c.country_code,
  case when s.share_school then trim(p.school) end as school,
  case when s.share_school then nullif(interoom_private.social_country_key(p.school), '') end as school_key
from interoom_private.social_globe_selections s
join public.profiles p on p.id = s.user_id
join interoom_private.social_globe_cities c on c.id = s.city_id
join interoom_private.social_globe_country_aliases a
  on a.code = c.country_code and a.alias = interoom_private.social_country_key(p.country);

revoke all on interoom_private.social_globe_cities, interoom_private.social_globe_selections,
  interoom_private.social_globe_placements from public, anon, authenticated;

create function interoom_private.social_globe_reset_selection() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.country is distinct from old.country and not exists (
    select 1
    from interoom_private.social_globe_country_aliases p
    join interoom_private.social_globe_country_aliases n on n.code = p.code
    where p.alias = interoom_private.social_country_key(old.country)
      and n.alias = interoom_private.social_country_key(new.country)
  ) then
    delete from interoom_private.social_globe_selections where user_id = new.id;
  elsif new.school is distinct from old.school then
    update interoom_private.social_globe_selections set share_school = false where user_id = new.id and share_school;
  end if;
  return new;
end;
$$;

create trigger social_globe_reset_selection
after update of country, school on public.profiles for each row
execute function interoom_private.social_globe_reset_selection();

create function interoom_private.social_globe_profile_result(actor uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'country', case when a.code is not null then jsonb_build_object('code', a.code, 'label', a.label) end,
    'city', case when c.id is not null then jsonb_build_object('id', c.id, 'label', c.label, 'region', c.region) end,
    'school', p.school,
    'share_school', c.id is not null and coalesce(s.share_school, false) and interoom_private.social_country_key(p.school) <> ''
  )
  from public.profiles p
  left join interoom_private.social_globe_country_aliases a on a.alias = interoom_private.social_country_key(p.country)
  left join interoom_private.social_globe_selections s on s.user_id = p.id
  left join interoom_private.social_globe_cities c on c.id = s.city_id and c.country_code = a.code
  where p.id = actor;
$$;

create function interoom_private.social_globe_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select interoom_private.social_globe_profile_result(interoom_private.dm_require_member());
$$;

create function interoom_private.social_globe_city_search(search_text text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  term text;
  result jsonb;
begin
  if search_text is null or char_length(search_text) > 80 then
    raise exception 'Invalid city search.' using errcode = '22023';
  end if;
  term := interoom_private.social_country_key(search_text);

  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'label', label, 'region', region) order by rank, label, region, id
  ), '[]'::jsonb) into result from (
    select c.id, c.label, c.region,
      case
        when name_key = term then 0
        when strpos(name_key, term) = 1 then 1
        when strpos(name_key, term) > 0 then 2
        else 3
      end as rank
    from public.profiles p
    join interoom_private.social_globe_country_aliases a on a.alias = interoom_private.social_country_key(p.country)
    join interoom_private.social_globe_cities c on c.country_code = a.code
    cross join lateral (select interoom_private.social_country_key(c.label) as name_key) normalized
    where p.id = actor and (term = '' or strpos(name_key, term) > 0
      or strpos(interoom_private.social_country_key(concat_ws(' ', c.label, c.region)), term) > 0)
    order by rank, c.label, c.region, c.id
    limit 30
  ) matches;
  return result;
end;
$$;

create function interoom_private.social_globe_save_profile(city_id integer, share_school boolean, expected_school text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  saved_country text;
  saved_school text;
begin
  -- Serialize selection writes with country/school edits and their reset trigger.
  select a.code, p.school into saved_country, saved_school
  from public.profiles p
  left join interoom_private.social_globe_country_aliases a on a.alias = interoom_private.social_country_key(p.country)
  where p.id = actor for update of p;

  if share_school is null or (share_school and (city_id is null or interoom_private.social_country_key(saved_school) = ''))
    or (city_id is not null and not exists (
      select 1 from interoom_private.social_globe_cities c where c.id = city_id and c.country_code = saved_country
    )) then
    raise exception 'Invalid globe selection.' using errcode = '22023';
  end if;
  if share_school and expected_school is distinct from saved_school then
    raise exception 'Your saved school has changed.' using errcode = '40001';
  end if;

  if city_id is null then
    delete from interoom_private.social_globe_selections where user_id = actor;
  else
    insert into interoom_private.social_globe_selections (user_id, city_id, share_school)
    values (actor, city_id, share_school)
    on conflict (user_id) do update set city_id = excluded.city_id, share_school = excluded.share_school;
  end if;

  return interoom_private.social_globe_profile_result(actor);
end;
$$;

create function interoom_private.social_globe_places(country_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  requested_code text := upper(trim(country_code));
  result jsonb;
begin
  if requested_code is null or requested_code !~ '^[A-Z]{2}$' then
    raise exception 'Invalid country.' using errcode = '22023';
  end if;

  with visible as materialized (
    select place.city_id, place.school, place.school_key
    from interoom_private.social_globe_placements place
    join interoom_private.social_member_peers(actor) peer on peer.id = place.user_id
    where place.country_code = requested_code and peer.discoverable
  ), city_counts as (
    select city_id, count(*) as count from visible group by city_id
  ), school_counts as (
    select city_id, min(school) as label, count(*) as count
    from visible where school_key is not null
    group by city_id, school_key
  ), school_lists as (
    select city_id, jsonb_agg(jsonb_build_object('label', label, 'count', count) order by count desc, label) as schools
    from school_counts group by city_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'label', c.label, 'region', c.region, 'coordinates', jsonb_build_array(c.longitude, c.latitude),
    'count', counts.count, 'schools', coalesce(schools.schools, '[]'::jsonb)
  ) order by counts.count desc, c.label, c.region, c.id), '[]'::jsonb)
  into result
  from city_counts counts
  join interoom_private.social_globe_cities c on c.id = counts.city_id
  left join school_lists schools on schools.city_id = counts.city_id;

  return result;
end;
$$;

create function interoom_private.social_directory_result(
  actor uuid, search_text text, section text, page_number integer, country_filter text, city_filter integer, school_filter text
) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  term text := lower(trim(search_text));
  result jsonb;
begin
  if term is null or char_length(term) > 80 or section is null or section not in ('discover', 'friends', 'requests')
    or page_number is null or page_number < 0 or page_number > 100000 then
    raise exception 'Invalid search.' using errcode = '22023';
  end if;

  with visible as materialized (
    select p.id, p.name, p.avatar_path, p.username, p.country, p.bio, p.interests, p.languages, p.discoverable, p.allow_requests,
      case when city_filter is null then p.school else coalesce(place.school, '') end as school,
      case when city_filter is null or place.school_key is not null then v.school end as verified_school,
      place.city_id as selected_city_id, place.school_key as selected_school_key,
      (coalesce(pref.allow_new_conversations, true) or exists (
        select 1 from public.dm_conversations c
        where c.user_low = least(actor, p.id) and c.user_high = greatest(actor, p.id)
      )) as can_message,
      case
        when f.status = 'accepted' then 'friends'
        when f.status = 'pending' and f.requester_id = actor then 'outgoing'
        when f.status = 'pending' then 'incoming'
        else 'none'
      end as relationship
    from interoom_private.social_member_peers(actor) p
    left join interoom_private.social_globe_placements place
      on place.user_id = p.id and place.city_id = city_filter and place.country_code = country_filter
    left join public.student_verifications v on v.user_id = p.id
    left join public.dm_preferences pref on pref.user_id = p.id
    left join public.friendships f on f.user_low = least(actor, p.id) and f.user_high = greatest(actor, p.id)
    where p.discoverable or f.status in ('pending', 'accepted')
  ), filtered as (
    select * from visible
    where ((section = 'discover' and discoverable)
      or (section = 'friends' and relationship = 'friends')
      or (section = 'requests' and relationship in ('incoming', 'outgoing')))
      and (term = '' or strpos(lower(concat_ws(' ', name, username, country, school, interests, languages)), ltrim(term, '@')) > 0)
      and (country_filter is null or interoom_private.social_country_key(country) in (
        select alias from interoom_private.social_globe_country_aliases where code = country_filter
      ))
      and (city_filter is null or selected_city_id is not null)
      and (school_filter is null or selected_school_key = school_filter)
  ), items as (
    select id, name, avatar_path, username, country, school, verified_school, bio, interests, languages, allow_requests, can_message, relationship
    from filtered
    order by case when relationship = 'incoming' then 0 else 1 end, lower(name), id
    limit 24 offset page_number::bigint * 24
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by case when relationship = 'incoming' then 0 else 1 end, lower(name), id) from items i), '[]'::jsonb),
    'total', (select count(*) from filtered),
    'incoming_count', (select count(*) from visible where relationship = 'incoming'),
    'friends_count', (select count(*) from visible where relationship = 'friends'),
    'own', coalesce(
      (select to_jsonb(d) - 'user_id' from public.member_details d where user_id = actor),
      jsonb_build_object('bio', '', 'interests', '', 'languages', '', 'discoverable', true, 'allow_requests', true)
    ) || jsonb_build_object('avatar_path', (select avatar_path from public.profiles where id = actor))
  ) into result;

  return result;
end;
$$;

create or replace function interoom_private.social_directory_result(
  actor uuid, search_text text, section text, page_number integer, country_filter text
) returns jsonb language sql stable set search_path = '' as $$
  select interoom_private.social_directory_result(actor, search_text, section, page_number, country_filter, null, null);
$$;

create function interoom_private.social_globe_directory(
  country_code text, city_id integer, school_name text, search_text text, page_number integer
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  requested_code text := upper(trim(country_code));
  school_key text;
  position jsonb;
begin
  if requested_code is null or requested_code !~ '^[A-Z]{2}$' or city_id is null or char_length(school_name) > 120 then
    raise exception 'Invalid globe filter.' using errcode = '22023';
  end if;
  school_key := interoom_private.social_country_key(school_name);
  if school_key = '' then
    raise exception 'Invalid school.' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'country', jsonb_build_object('code', a.code, 'label', a.label),
    'city', jsonb_build_object('id', c.id, 'label', c.label, 'region', c.region)
  ) into position
  from interoom_private.social_globe_cities c
  join interoom_private.social_globe_country_aliases a on a.alias = lower(requested_code) and a.code = c.country_code
  where c.id = city_id and c.country_code = requested_code;
  if position is null then
    raise exception 'Invalid globe city.' using errcode = '22023';
  end if;

  return interoom_private.social_directory_result(actor, search_text, 'discover', page_number, requested_code, city_id, school_key)
    || jsonb_build_object('place', position);
end;
$$;

create function public.social_globe_profile() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_globe_profile();
$$;

create function public.social_globe_city_search(search_text text default '') returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_globe_city_search(search_text);
$$;

create function public.social_globe_save_profile(city_id integer, share_school boolean, expected_school text default null) returns jsonb
language sql security invoker set search_path = '' as $$
  select interoom_private.social_globe_save_profile(city_id, share_school, expected_school);
$$;

create function public.social_globe_places(country_code text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_globe_places(country_code);
$$;

create function public.social_globe_directory(
  country_code text, city_id integer, school_name text default null, search_text text default '', page_number integer default 0
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_globe_directory(country_code, city_id, school_name, search_text, page_number);
$$;

revoke all on function
  interoom_private.social_globe_reset_selection(),
  interoom_private.social_globe_profile_result(uuid),
  interoom_private.social_directory_result(uuid, text, text, integer, text, integer, text),
  interoom_private.social_globe_profile(),
  interoom_private.social_globe_city_search(text),
  interoom_private.social_globe_save_profile(integer, boolean, text),
  interoom_private.social_globe_places(text),
  interoom_private.social_globe_directory(text, integer, text, text, integer),
  public.social_globe_profile(),
  public.social_globe_city_search(text),
  public.social_globe_save_profile(integer, boolean, text),
  public.social_globe_places(text),
  public.social_globe_directory(text, integer, text, text, integer)
from public, anon, authenticated;
grant execute on function
  interoom_private.social_globe_profile(),
  interoom_private.social_globe_city_search(text),
  interoom_private.social_globe_save_profile(integer, boolean, text),
  interoom_private.social_globe_places(text),
  interoom_private.social_globe_directory(text, integer, text, text, integer),
  public.social_globe_profile(),
  public.social_globe_city_search(text),
  public.social_globe_save_profile(integer, boolean, text),
  public.social_globe_places(text),
  public.social_globe_directory(text, integer, text, text, integer)
to authenticated;

commit;
