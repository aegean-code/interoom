begin;

create or replace function interoom_private.social_globe_countries() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  result jsonb;
begin
  with student_counts as (
    select country.code, country.label, count(*) as count
    from interoom_private.social_member_peers(actor) p
    join interoom_private.social_globe_country_aliases country on country.alias = interoom_private.social_country_key(p.country)
    where p.discoverable
    group by country.code, country.label
  ), campus_countries as (
    select distinct country.code, country.label
    from public.institutions i
    join interoom_private.social_globe_cities c on c.id = i.city_id and c.country_code = i.country_code
    join interoom_private.social_globe_country_aliases country on country.alias = lower(i.country_code) and country.code = i.country_code
    where i.listed and i.location_verified_at is not null
  ), countries as (
    select coalesce(s.code, c.code) as code, coalesce(s.label, c.label) as label, coalesce(s.count, 0) as count
    from student_counts s full join campus_countries c on c.code = s.code
  )
  select coalesce(jsonb_agg(to_jsonb(countries) order by label, code), '[]'::jsonb) into result from countries;
  return result;
end;
$$;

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
    group by city_id, school_key having count(*) >= 3
  ), catalog as (
    select i.id, i.name, i.campus, i.city_id, jsonb_build_object(
      'id', i.id, 'label', i.name, 'region', i.campus, 'kind', i.kind, 'city', c.label,
      'coordinates', jsonb_build_array(i.longitude, i.latitude)
    ) as campus_details
    from public.institutions i
    join interoom_private.social_globe_cities c on c.id = i.city_id and c.country_code = i.country_code
    where i.country_code = requested_code and i.listed and i.location_verified_at is not null
  ), school_lists as (
    -- Keep the thresholded school list contract for the existing directory and older clients.
    select s.city_id, jsonb_agg(
      coalesce(i.campus_details, jsonb_build_object('label', s.label)) || jsonb_build_object('count', s.count)
      order by s.count desc, s.label, s.school_key
    ) as schools
    from school_counts s left join catalog i on i.city_id = s.city_id and i.id::text = s.school_key
    group by s.city_id
  ), campus_lists as (
    select i.city_id, jsonb_agg(i.campus_details || jsonb_build_object('count', s.count)
      order by i.name, i.campus, i.id) as campuses
    from catalog i left join school_counts s on s.city_id = i.city_id and s.school_key = i.id::text
    group by i.city_id
  ), locations as (
    select city_id from city_counts
    union
    select city_id from campus_lists
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'label', c.label, 'region', c.region, 'coordinates', jsonb_build_array(c.longitude, c.latitude),
    'count', coalesce(counts.count, 0), 'schools', coalesce(schools.schools, '[]'::jsonb),
    'campuses', coalesce(public_campuses.campuses, '[]'::jsonb)
  ) order by coalesce(counts.count, 0) desc, c.label, c.region, c.id), '[]'::jsonb)
  into result
  from locations l join interoom_private.social_globe_cities c on c.id = l.city_id
  left join city_counts counts on counts.city_id = c.id
  left join school_lists schools on schools.city_id = c.id
  left join campus_lists public_campuses on public_campuses.city_id = c.id;
  return result;
end;
$$;

commit;
