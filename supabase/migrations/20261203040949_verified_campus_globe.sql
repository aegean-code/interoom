begin;

alter table public.institutions
  add column city_id integer references interoom_private.social_globe_cities(id),
  add column latitude double precision,
  add column longitude double precision,
  add column location_source text,
  add column location_verified_at timestamptz,
  add column location_version integer not null default 1,
  add constraint institutions_verified_location check (
    (city_id is null and latitude is null and longitude is null and location_verified_at is null and location_source is null)
    or (listed and city_id is not null and latitude is not null and longitude is not null
      and latitude between -90 and 90 and longitude between -180 and 180 and location_verified_at is not null
      and location_source is not null and location_source ~ '^https://[^[:space:]]+$')
  );
create index institutions_city_idx on public.institutions(city_id) where city_id is not null;

-- Catalog entries are public places. These points are on institution grounds.
-- Addresses cross-checked with ibo.org/school/049262/, auca.kg/en/contact_us/,
-- ucentralasia.org/contact-us and yis.ac.jp/contact/.
update public.institutions i set city_id = loc.city_id, latitude = loc.lat, longitude = loc.lon,
  location_source = loc.source, location_verified_at = now()
from (values
  ('Bishkek International School', 'KG', 'Bishkek', 1159150813, 42.853891, 74.580401, 'https://www.openstreetmap.org/way/152341327'),
  ('American University of Central Asia', 'KG', 'Bishkek', 1159150813, 42.811154, 74.627372, 'https://yandex.com/maps/10309/bishkek/house/Y00YcAVnSkIFQFpofXRwcH1mYA%3D%3D/'),
  ('University of Central Asia', 'TJ', 'Khorog', 1159146325, 37.492474, 71.589477, 'https://www.openstreetmap.org/way/174004707'),
  ('University of Central Asia', 'KG', 'Naryn', 1159128371, 41.430193, 75.902805, 'https://www.openstreetmap.org/way/440148147'),
  ('Yokohama International School', 'JP', 'Yokohama', 1159147167, 35.429881, 139.665825, 'https://commons.wikimedia.org/wiki/Category:Yokohama_International_School')
) as loc(name, country_code, city, city_id, lat, lon, source)
where i.name = loc.name and i.country_code = loc.country_code and i.city = loc.city;

create or replace view interoom_private.social_globe_placements with (security_invoker = true) as
select p.id as user_id, c.id as city_id, c.country_code,
  case when i.id is not null then i.name when pi.user_id is null and s.share_school then trim(p.school) end as school,
  case when i.id is not null then i.id::text
    when pi.user_id is null and s.share_school then nullif(interoom_private.social_country_key(p.school), '') end as school_key
from public.profiles p
join interoom_private.social_globe_country_aliases a on a.alias = interoom_private.social_country_key(p.country)
left join interoom_private.social_globe_selections s on s.user_id = p.id
left join interoom_private.profile_institutions pi on pi.user_id = p.id
left join public.institutions i on i.id = pi.institution_id and pi.share_campus and i.location_verified_at is not null
  and i.country_code = a.code
join interoom_private.social_globe_cities c on c.id = coalesce(i.city_id, s.city_id) and c.country_code = a.code;

-- Calculate privacy thresholds from the same viewer-specific peer set used by
-- Members. The viewer, hidden members and both directions of blocks are absent.
create or replace function interoom_private.social_globe_places(country_code text) returns jsonb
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
    select city_id, school_key, min(school) as label, count(*) as count
    from visible where school_key is not null
    group by city_id, school_key
    having count(*) >= 3
  ), school_lists as (
    select school.city_id, jsonb_agg(
      jsonb_build_object('label', school.label, 'count', school.count) ||
      case when i.id is not null then jsonb_build_object(
        'id', i.id, 'region', i.campus, 'kind', i.kind, 'city', globe_city.label,
        'coordinates', jsonb_build_array(i.longitude, i.latitude)) else '{}'::jsonb end
      order by school.count desc, school.label, school.school_key
    ) as schools
    from school_counts school
    left join public.institutions i on i.id = case
      when school.school_key ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      then school.school_key::uuid end and i.city_id = school.city_id and i.location_verified_at is not null
    left join interoom_private.social_globe_cities globe_city on globe_city.id = i.city_id
    group by school.city_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'label', c.label, 'region', c.region, 'coordinates', jsonb_build_array(c.longitude, c.latitude),
    'count', counts.count, 'schools', coalesce(schools.schools, '[]'::jsonb)
  ) order by counts.count desc, c.label, c.region, c.id), '[]'::jsonb)
  into result
  from city_counts counts
  join interoom_private.social_globe_cities c on c.id = counts.city_id
  left join school_lists schools on schools.city_id = c.id;
  return result;
end;
$$;

create or replace function interoom_private.social_directory_result(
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

  with peers as materialized (
    select * from interoom_private.social_member_peers(actor)
  ), eligible_schools as (
    select place.school_key
    from interoom_private.social_globe_placements place join peers p on p.id = place.user_id
    where place.city_id = city_filter and place.country_code = country_filter and place.school_key is not null and p.discoverable
    group by place.school_key having count(*) >= 3
  ), visible as materialized (
    select p.id, p.name, p.avatar_path, p.username, p.country, p.bio, p.interests, p.languages, p.discoverable, p.allow_requests,
      case when city_filter is null then p.school when eligible.school_key is not null then place.school else '' end as school,
      case when city_filter is null or eligible.school_key is not null then v.school end as verified_school,
      place.city_id as selected_city_id, eligible.school_key as selected_school_key,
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
    from peers p
    left join interoom_private.social_globe_placements place
      on place.user_id = p.id and place.city_id = city_filter and place.country_code = country_filter
    left join eligible_schools eligible on eligible.school_key = place.school_key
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

create or replace function interoom_private.social_globe_directory(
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
    || jsonb_build_object('place', position || jsonb_build_object('campus', case when school_key ~ '^[a-f0-9-]{36}$' then (
      select jsonb_build_object('name', s->>'label', 'label', s->>'region')
      from jsonb_array_elements(interoom_private.social_globe_places(requested_code)) c
      cross join lateral jsonb_array_elements(c->'schools') s
      where (c->>'id')::integer = social_globe_directory.city_id and s->>'id' = school_key
    ) end));
end;
$$;

create function interoom_private.campus_admin_list(search_text text, pending_only boolean, page_number integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare term text := interoom_private.social_country_key(search_text);
begin
  perform interoom_private.trust_require_admin();
  if term is null or char_length(term) > 120 or pending_only is null
    or page_number is null or page_number not between 0 and 100000 then
    raise exception 'Invalid campus search.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(i) order by i.name, i.country_code, i.city, i.id)
    from (
      select i.id, i.name, i.kind, i.country_code, i.city, i.campus, i.listed,
        i.location_version, i.latitude, i.longitude, i.location_source, i.location_verified_at,
        i.city_id, c.label as city_label, c.region as city_region
      from public.institutions i
      left join interoom_private.social_globe_cities c on c.id = i.city_id
      where (not pending_only or i.location_verified_at is null)
        and (term = '' or strpos(interoom_private.social_country_key(concat_ws(' ', i.name, i.city, i.campus, i.country_code)), term) > 0)
      order by i.name, i.country_code, i.city, i.id limit 26 offset page_number::bigint * 25
    ) i
  ), '[]'::jsonb);
end;
$$;

create function interoom_private.campus_admin_cities(country text, search_text text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare term text := interoom_private.social_country_key(search_text);
begin
  perform interoom_private.trust_require_admin();
  if term is null or char_length(term) > 100 then
    raise exception 'Invalid city search.' using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(c) order by label, region, id) from (
    select id, label, region from interoom_private.social_globe_cities
    where country_code = country and (term = '' or strpos(interoom_private.social_country_key(concat_ws(' ', label, region)), term) > 0)
    order by label, region, id limit 30
  ) c), '[]'::jsonb);
end;
$$;

create function interoom_private.campus_admin_save(
  campus_id uuid, expected_version integer, decision text, campus_city_id integer,
  campus_latitude double precision, campus_longitude double precision, source_url text
) returns void language plpgsql security definer set search_path = '' as $$
declare catalog public.institutions%rowtype;
begin
  perform interoom_private.trust_require_admin();
  select * into catalog from public.institutions where id = campus_id for update;
  if not found or expected_version is distinct from catalog.location_version then
    raise exception 'This campus has changed. Refresh and try again.' using errcode = '40001';
  end if;
  if decision = 'verify' then
    if campus_latitude is null or campus_latitude not between -90 and 90
      or campus_longitude is null or campus_longitude not between -180 and 180
      or source_url is null or char_length(source_url) > 1000 or source_url !~ '^https://[^/@[:space:]]+(/[^[:space:]]*)?$'
      or not exists (select 1 from interoom_private.social_globe_cities
        where id = campus_city_id and country_code = catalog.country_code) then
      raise exception 'Choose a city and enter valid campus coordinates and their HTTPS source.' using errcode = '22023';
    end if;
    update public.institutions set listed = true, city_id = campus_city_id, latitude = campus_latitude,
      longitude = campus_longitude, location_source = source_url, location_verified_at = now(), location_version = location_version + 1
    where id = campus_id;
  elsif decision in ('list', 'pending') then
    update public.institutions set listed = decision = 'list', city_id = null, latitude = null,
      longitude = null, location_source = null, location_verified_at = null, location_version = location_version + 1
    where id = campus_id;
  else
    raise exception 'Choose a location review decision.' using errcode = '22023';
  end if;
end;
$$;

create function public.campus_admin_list(search_text text, pending_only boolean, page_number integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_admin_list($1,$2,$3);
$$;
create function public.campus_admin_cities(country text, search_text text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select interoom_private.campus_admin_cities($1,$2);
$$;
create function public.campus_admin_save(
  campus_id uuid, expected_version integer, decision text, campus_city_id integer,
  campus_latitude double precision, campus_longitude double precision, source_url text
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.campus_admin_save($1,$2,$3,$4,$5,$6,$7);
$$;

revoke all on function interoom_private.campus_admin_list(text,boolean,integer), public.campus_admin_list(text,boolean,integer),
  interoom_private.campus_admin_cities(text,text), public.campus_admin_cities(text,text),
  interoom_private.campus_admin_save(uuid,integer,text,integer,double precision,double precision,text),
  public.campus_admin_save(uuid,integer,text,integer,double precision,double precision,text)
from public, anon, authenticated;
grant execute on function interoom_private.campus_admin_list(text,boolean,integer), public.campus_admin_list(text,boolean,integer),
  interoom_private.campus_admin_cities(text,text), public.campus_admin_cities(text,text),
  interoom_private.campus_admin_save(uuid,integer,text,integer,double precision,double precision,text),
  public.campus_admin_save(uuid,integer,text,integer,double precision,double precision,text) to authenticated;

commit;
