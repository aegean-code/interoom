begin;
set local lock_timeout = '5s';

alter table public.member_details
  add column subjects text not null default '' check (char_length(subjects) <= 160),
  add column international_experience text not null default '' check (char_length(international_experience) <= 180),
  add column match_rooms boolean not null default false;

create function interoom_private.social_save_profile_details(
  p_bio text, p_interests text, p_languages text, p_discoverable boolean, p_allow_requests boolean,
  p_subjects text, p_international_experience text, p_match_rooms boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if p_subjects is null or char_length(p_subjects) > 160 or p_international_experience is null
    or char_length(p_international_experience) > 180 or p_match_rooms is null then
    raise exception 'Check the recommendation profile fields.' using errcode = '22023';
  end if;
  perform interoom_private.social_save_profile(p_bio, p_interests, p_languages, p_discoverable, p_allow_requests);
  update public.member_details set subjects = trim(p_subjects), international_experience = trim(p_international_experience),
    match_rooms = p_match_rooms where user_id = actor;
end;
$$;

-- Return one matching tag in the viewer's own wording.
create function interoom_private.social_shared_tag(viewer_tags text, peer_tags text) returns text
language sql immutable set search_path = '' as $$
  select trim(v.tag)
  from regexp_split_to_table(viewer_tags, '[,;\n]+') with ordinality v(tag, position)
  where trim(v.tag) <> '' and exists (
    select 1 from regexp_split_to_table(peer_tags, '[,;\n]+') p(tag)
    where lower(regexp_replace(trim(v.tag), '[[:space:]]+', ' ', 'g'))
      = lower(regexp_replace(trim(p.tag), '[[:space:]]+', ' ', 'g'))
  )
  order by v.position limit 1;
$$;

create function interoom_private.social_recommendations(search_text text, match_filter text, page_number integer) returns jsonb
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
    select p.id, p.name, p.avatar_path, p.username, p.country, p.school, p.bio, p.interests, p.languages, p.allow_requests,
      v.school as verified_school,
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
      and (term = '' or strpos(lower(concat_ws(' ', p.name, p.username, p.country, p.school, p.interests, p.languages)), ltrim(term, '@')) > 0)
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

create function public.social_save_profile_details(
  p_bio text, p_interests text, p_languages text, p_discoverable boolean, p_allow_requests boolean,
  p_subjects text, p_international_experience text, p_match_rooms boolean
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.social_save_profile_details($1, $2, $3, $4, $5, $6, $7, $8);
$$;
create function public.social_recommendations(search_text text, match_filter text, page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.social_recommendations($1, $2, $3);
$$;

revoke all on function interoom_private.social_shared_tag(text,text),
  interoom_private.social_save_profile_details(text,text,text,boolean,boolean,text,text,boolean),
  public.social_save_profile_details(text,text,text,boolean,boolean,text,text,boolean),
  interoom_private.social_recommendations(text,text,integer), public.social_recommendations(text,text,integer)
from public, anon, authenticated;
grant execute on function interoom_private.social_save_profile_details(text,text,text,boolean,boolean,text,text,boolean),
  public.social_save_profile_details(text,text,text,boolean,boolean,text,text,boolean),
  interoom_private.social_recommendations(text,text,integer), public.social_recommendations(text,text,integer)
to authenticated;

commit;
