begin;

-- Keep existing preferences and values. Opting out hides the fields before
-- member search or recommendation scoring while retaining the owner's draft.
alter table public.member_details add column show_optional_details boolean not null default true;

create or replace function interoom_private.social_member_peers(actor uuid)
returns table (
  id uuid, name text, avatar_path text, username text, country text, school text,
  bio text, interests text, languages text, discoverable boolean, allow_requests boolean
)
language sql stable set search_path = '' as $$
  select p.id, p.name, p.avatar_path, p.username, p.country, p.school,
    case when d.show_optional_details then d.bio else '' end,
    case when d.show_optional_details then d.interests else '' end,
    case when d.show_optional_details then d.languages else '' end,
    coalesce(d.discoverable, true), coalesce(d.allow_requests, true)
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.member_details d on d.user_id = p.id
  where p.id <> actor
    and u.email_confirmed_at is not null
    and u.deleted_at is null
    and not coalesce(u.is_anonymous, false)
    and not interoom_private.dm_blocked(p.id);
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

  if city_filter is not null or school_filter is not null then
    raise exception 'Member filtering is available at country level.' using errcode = '22023';
  end if;

  with peers as materialized (
    select * from interoom_private.social_member_peers(actor)
  ), visible as materialized (
    select p.id, p.name, p.avatar_path, p.username, p.country, p.bio, p.interests, p.languages,
      case when d.show_optional_details then d.subjects else '' end as subjects, p.discoverable, p.allow_requests,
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
    left join public.member_details d on d.user_id = p.id
    left join public.student_verifications v on v.user_id = p.id
    left join public.dm_preferences pref on pref.user_id = p.id
    left join public.friendships f on f.user_low = least(actor, p.id) and f.user_high = greatest(actor, p.id)
    where p.discoverable or f.status in ('pending', 'accepted')
  ), filtered as (
    select * from visible
    where ((section = 'discover' and discoverable)
      or (section = 'friends' and relationship = 'friends')
      or (section = 'requests' and relationship in ('incoming', 'outgoing')))
      and (term = '' or strpos(lower(concat_ws(' ', name, username, country, interests, languages, subjects)), ltrim(term, '@')) > 0)
      and (country_filter is null or interoom_private.social_country_key(country) in (
        select alias from interoom_private.social_globe_country_aliases where code = country_filter
      ))
  ), items as (
    select id, name, avatar_path, username, country, school, verified_school, bio, interests, languages, subjects, allow_requests, can_message, relationship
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
    select p.id, p.name, p.avatar_path, p.username, p.country, ''::text as school, p.bio, p.interests, p.languages,
      case when d.show_optional_details then d.subjects else '' end as subjects, p.allow_requests,
      case when v.user_id is not null then 'verified' end as verified_school,
      (coalesce(pref.allow_new_conversations, true) or exists (
        select 1 from public.dm_conversations c where c.user_low = least(actor, p.id) and c.user_high = greatest(actor, p.id)
      )) as can_message,
      case when profile.show_optional_details then interoom_private.social_shared_tag(profile.interests, p.interests) end as interest,
      case when profile.show_optional_details then interoom_private.social_shared_tag(profile.languages, p.languages) end as language,
      case when profile.show_optional_details and d.show_optional_details then interoom_private.social_shared_tag(profile.subjects, d.subjects) end as subject,
      case when profile.show_optional_details and d.show_optional_details then interoom_private.social_shared_tag(profile.international_experience, d.international_experience) end as experience,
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
      and (term = '' or strpos(lower(concat_ws(' ', p.name, p.username, p.country, p.interests, p.languages,
        case when d.show_optional_details then d.subjects end)), ltrim(term, '@')) > 0)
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
    select id, name, avatar_path, username, country, school, bio, interests, languages, subjects, allow_requests, can_message, verified_school,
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

create function interoom_private.social_save_profile_visibility(
  p_bio text, p_interests text, p_languages text, p_discoverable boolean, p_allow_requests boolean,
  p_subjects text, p_international_experience text, p_match_rooms boolean, p_show_optional_details boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if p_show_optional_details is null then raise exception 'Choose who can see optional details.' using errcode='22023'; end if;
  perform interoom_private.social_save_profile_details(p_bio,p_interests,p_languages,p_discoverable,
    p_allow_requests,p_subjects,p_international_experience,p_match_rooms);
  update public.member_details set show_optional_details=p_show_optional_details where user_id=actor;
end;
$$;

create function public.social_save_profile_visibility(
  p_bio text, p_interests text, p_languages text, p_discoverable boolean, p_allow_requests boolean,
  p_subjects text, p_international_experience text, p_match_rooms boolean, p_show_optional_details boolean
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.social_save_profile_visibility($1,$2,$3,$4,$5,$6,$7,$8,$9);
$$;
revoke all on function public.social_save_profile_visibility(text,text,text,boolean,boolean,text,text,boolean,boolean),
  interoom_private.social_save_profile_visibility(text,text,text,boolean,boolean,text,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.social_save_profile_visibility(text,text,text,boolean,boolean,text,text,boolean,boolean),
  interoom_private.social_save_profile_visibility(text,text,text,boolean,boolean,text,text,boolean,boolean) to authenticated;

commit;
