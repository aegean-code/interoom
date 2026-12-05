begin;
set local lock_timeout = '5s';

-- Apply after the frontend reads its own school through the staged RPC and
-- embeds only user_id from the badge relation. Profile writes keep their grants.
revoke select on public.profiles from public, anon, authenticated;
revoke select (school) on public.profiles from public, anon, authenticated;
grant select (id, name, username, country, avatar_path) on public.profiles to authenticated;

revoke select on public.student_verifications from public, anon, authenticated;
revoke select (school, verified_at) on public.student_verifications from public, anon, authenticated;
grant select (user_id) on public.student_verifications to authenticated;

-- Hidden member cards stay out of direct queries and message search. Names
-- are still available for authored content already visible to the viewer.
create function interoom_private.profile_visible_to_member(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) = target
    or not exists (select 1 from public.member_details where user_id = target and not discoverable)
    or exists (select 1 from public.ambassadors where user_id = target)
    or exists (
      select 1 from public.posts p where p.author_id = target and not p.moderated
        and (not starts_with(p.room_id, 'campus-') or interoom_private.campus_room_access(p.room_id))
    )
    or exists (
      select 1 from public.replies r join public.posts p on p.id = r.post_id
      where r.author_id = target and not r.moderated and not p.moderated
        and (not starts_with(p.room_id, 'campus-') or interoom_private.campus_room_access(p.room_id))
    )
    or exists (
      select 1 from public.messages m where m.author_id = target and not m.moderated and not starts_with(m.room_id, 'campus-')
    );
$$;
revoke all on function interoom_private.profile_visible_to_member(uuid) from public, anon, authenticated;
grant execute on function interoom_private.profile_visible_to_member(uuid) to authenticated;

alter policy "Members can read display profiles" on public.profiles
  using (interoom_private.profile_visible_to_member(id));
alter policy student_badges_members on public.student_verifications
  using (exists (select 1 from public.profiles p where p.id = student_verifications.user_id));

create or replace function interoom_private.dm_search_members(search_text text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := interoom_private.dm_require_member(); term text := lower(trim(search_text));
begin
  if term is null or char_length(term)<2 then return '[]'::jsonb; end if;
  if char_length(term)>80 then raise exception 'Search is too long' using errcode='22023'; end if;
  return coalesce((select jsonb_agg(to_jsonb(p)) from (
    select p.id,p.name,p.avatar_path,p.username from public.profiles p join auth.users u on u.id=p.id
    left join public.member_details d on d.user_id = p.id
    left join public.dm_preferences pref on pref.user_id=p.id
    where p.id<>actor and u.email_confirmed_at is not null and u.deleted_at is null
      and not coalesce(u.is_anonymous,false) and coalesce(pref.allow_new_conversations,true)
      and coalesce(d.discoverable, true)
      and not interoom_private.dm_blocked(p.id)
      and (strpos(lower(p.name),term)>0 or strpos(p.username,ltrim(term,'@'))>0)
    order by p.name,p.id limit 25
  ) p),'[]'::jsonb);
end;
$$;

-- Preserve the member-card response shape without returning affiliation.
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

  if city_filter is not null or school_filter is not null then
    raise exception 'Member filtering is available at country level.' using errcode = '22023';
  end if;

  with peers as materialized (
    select * from interoom_private.social_member_peers(actor)
  ), visible as materialized (
    select p.id, p.name, p.avatar_path, p.username, p.country, p.bio, p.interests, p.languages, p.discoverable, p.allow_requests,
      ''::text as school, case when v.user_id is not null then 'verified' end as verified_school,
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
    left join public.student_verifications v on v.user_id = p.id
    left join public.dm_preferences pref on pref.user_id = p.id
    left join public.friendships f on f.user_low = least(actor, p.id) and f.user_high = greatest(actor, p.id)
    where p.discoverable or f.status in ('pending', 'accepted')
  ), filtered as (
    select * from visible
    where ((section = 'discover' and discoverable)
      or (section = 'friends' and relationship = 'friends')
      or (section = 'requests' and relationship in ('incoming', 'outgoing')))
      and (term = '' or strpos(lower(concat_ws(' ', name, username, country, interests, languages)), ltrim(term, '@')) > 0)
      and (country_filter is null or interoom_private.social_country_key(country) in (
        select alias from interoom_private.social_globe_country_aliases where code = country_filter
      ))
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

create or replace function interoom_private.social_recommendations(search_text text, match_filter text, page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  term text := lower(trim(search_text));
  profile public.member_details;
  week_start date := date_trunc('week', now() at time zone 'UTC')::date;
  result jsonb;
begin
  if term is null or char_length(term) > 80 or match_filter is null
    or match_filter not in ('all', 'interests', 'languages', 'subjects', 'communities', 'friends', 'experience')
    or page_number is null or page_number not between 0 and 100000 then
    raise exception 'Invalid recommendation filters.' using errcode = '22023';
  end if;

  select * into profile from public.member_details where user_id = actor;
  with peers as materialized (
    select p.*, f.status, f.requester_id
    from interoom_private.social_member_peers(actor) p
    left join public.friendships f on f.user_low = least(actor, p.id) and f.user_high = greatest(actor, p.id)
  ), my_discoverable_friends as (
    select id from peers where status = 'accepted' and discoverable
  ), shared_rooms as (
    select distinct theirs.user_id
    from public.room_memberships ours
    join public.room_memberships theirs on theirs.room_id = ours.room_id and theirs.user_id <> actor
    where profile.match_rooms and ours.user_id = actor and not starts_with(ours.room_id, 'campus-')
  ), matches as materialized (
    select p.id, p.name, p.avatar_path, p.username, p.country, ''::text as school, p.bio, p.interests, p.languages, p.allow_requests,
      case when v.user_id is not null then 'verified' end as verified_school,
      (coalesce(pref.allow_new_conversations, true) or exists (
        select 1 from public.dm_conversations c where c.user_low = least(actor, p.id) and c.user_high = greatest(actor, p.id)
      )) as can_message,
      interoom_private.social_shared_tag(profile.interests, p.interests) as interest,
      interoom_private.social_shared_tag(profile.languages, p.languages) as language,
      interoom_private.social_shared_tag(profile.subjects, d.subjects) as subject,
      interoom_private.social_shared_tag(profile.international_experience, d.international_experience) as experience,
      (coalesce(d.match_rooms, false) and room.user_id is not null) as community,
      exists (
        select 1 from my_discoverable_friends m join public.friendships f
          on f.user_low = least(p.id, m.id) and f.user_high = greatest(p.id, m.id) and f.status = 'accepted'
      ) as mutual
    from peers p
    left join public.member_details d on d.user_id = p.id
    left join public.student_verifications v on v.user_id = p.id
    left join public.dm_preferences pref on pref.user_id = p.id
    left join shared_rooms room on room.user_id = p.id
    where p.discoverable and coalesce(p.status, '') not in ('pending', 'accepted')
      and (term = '' or strpos(lower(concat_ws(' ', p.name, p.username, p.country, p.interests, p.languages)), ltrim(term, '@')) > 0)
  ), ranked as materialized (
    select m.*,
      (subject is not null)::int * 5 + (interest is not null)::int * 4
      + (language is not null)::int * 3 + mutual::int * 3 + (experience is not null)::int * 2 + community::int * 2 as score,
      md5(actor::text || m.id::text || week_start::text) as weekly_order
    from matches m
    where case match_filter
      when 'interests' then interest is not null
      when 'languages' then language is not null
      when 'subjects' then subject is not null
      when 'communities' then community
      when 'friends' then mutual
      when 'experience' then experience is not null
      else subject is not null or interest is not null or language is not null or mutual or experience is not null or community
    end
  ), candidates as (
    select id, name, avatar_path, username, country, school, bio, interests, languages, allow_requests, can_message, verified_school,
      'none' as relationship, score, weekly_order, array_remove(array[
        'Both study ' || subject,
        'Shared interest: ' || interest,
        'Both speak ' || language,
        case when mutual then 'Mutual friends' end,
        'Shared international experience: ' || experience,
        case when community then 'Shared discussion room' end
      ], null) as reasons
    from ranked
    order by score desc, weekly_order, id
    limit 24 offset page_number::bigint * 24
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(c) - 'score' - 'weekly_order' order by score desc, weekly_order, id) from candidates c), '[]'::jsonb),
    'total', (select count(*) from ranked),
    'incoming_count', (select count(*) from peers where status = 'pending' and requester_id <> actor),
    'friends_count', (select count(*) from peers where status = 'accepted'),
    'own', coalesce((select to_jsonb(d) - 'user_id' from public.member_details d where user_id = actor),
      jsonb_build_object('bio', '', 'interests', '', 'languages', '', 'discoverable', true, 'allow_requests', true))
      || jsonb_build_object('avatar_path', (select avatar_path from public.profiles where id = actor))
  ) into result;
  return result;
end;
$$;

-- Older bookmarked location URLs and app versions receive country results.
create or replace function interoom_private.social_globe_directory(
  country_code text, city_id integer, school_name text, search_text text, page_number integer
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select interoom_private.social_country_directory(country_code, search_text, page_number);
$$;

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
    group by country.code, country.label having count(*) >= 3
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
    select city_id, count(*) as count from visible group by city_id having count(*) >= 3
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
