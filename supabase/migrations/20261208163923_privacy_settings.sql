begin;
set local lock_timeout = '5s';

-- Separate settings writes from biography edits. Both keep the existing
-- columns and defaults, and each upsert updates only the fields it owns.
create function interoom_private.set_profile_privacy(
  show_in_discovery boolean, show_profile_details boolean, accept_friend_requests boolean, match_discussion_rooms boolean
) returns void language sql security definer set search_path = '' as $$
  insert into public.member_details(user_id, discoverable, show_optional_details, allow_requests, match_rooms)
    values(interoom_private.dm_require_member(), $1, $2, $3, $4)
    on conflict(user_id) do update set discoverable = excluded.discoverable,
      show_optional_details = excluded.show_optional_details, allow_requests = excluded.allow_requests, match_rooms = excluded.match_rooms;
$$;
create function interoom_private.edit_profile_content(
  bio text, interests text, languages text, subjects text, international_experience text
) returns void language sql security definer set search_path = '' as $$
  insert into public.member_details(user_id, bio, interests, languages, subjects, international_experience)
    values(interoom_private.dm_require_member(), btrim($1), btrim($2), btrim($3), btrim($4), btrim($5))
    on conflict(user_id) do update set bio = excluded.bio, interests = excluded.interests, languages = excluded.languages,
      subjects = excluded.subjects, international_experience = excluded.international_experience;
$$;

create function interoom_private.set_campus_sharing(expected_institution uuid, share_location boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if share_location is null then raise exception 'Choose a location preference.' using errcode = '22023'; end if;
  update interoom_private.profile_institutions pi set share_campus = share_location
    where pi.user_id = actor and pi.institution_id = expected_institution;
  if not found then raise exception 'Your school affiliation changed. Refresh settings.' using errcode = '40001'; end if;
end;
$$;

create function interoom_private.list_blocked_members(page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := interoom_private.dm_require_member();
begin
  if page_number is null or page_number not between 0 and 10000 then
    raise exception 'Invalid page.' using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.created_at desc, b.id)
    from (
      select b.blocked_id as id, p.name, b.created_at from public.user_blocks b
      join public.profiles p on p.id = b.blocked_id where b.blocker_id = actor
      order by b.created_at desc, b.blocked_id limit 26 offset page_number * 25
    ) b), '[]'::jsonb);
end;
$$;

create function public.set_profile_privacy(
  show_in_discovery boolean, show_profile_details boolean, accept_friend_requests boolean, match_discussion_rooms boolean
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.set_profile_privacy($1,$2,$3,$4);
$$;
create function public.edit_profile_content(
  bio text, interests text, languages text, subjects text, international_experience text
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.edit_profile_content($1,$2,$3,$4,$5);
$$;
create function public.set_campus_sharing(expected_institution uuid, share_location boolean) returns void
language sql security invoker set search_path = '' as $$ select interoom_private.set_campus_sharing($1,$2); $$;
create function public.list_blocked_members(page_number integer default 0) returns jsonb
language sql stable security invoker set search_path = '' as $$ select interoom_private.list_blocked_members($1); $$;

revoke all on function public.set_profile_privacy(boolean,boolean,boolean,boolean), public.edit_profile_content(text,text,text,text,text),
  public.set_campus_sharing(uuid,boolean), public.list_blocked_members(integer),
  interoom_private.set_profile_privacy(boolean,boolean,boolean,boolean), interoom_private.edit_profile_content(text,text,text,text,text),
  interoom_private.set_campus_sharing(uuid,boolean), interoom_private.list_blocked_members(integer) from public, anon, authenticated;
grant execute on function public.set_profile_privacy(boolean,boolean,boolean,boolean), public.edit_profile_content(text,text,text,text,text),
  public.set_campus_sharing(uuid,boolean), public.list_blocked_members(integer),
  interoom_private.set_profile_privacy(boolean,boolean,boolean,boolean), interoom_private.edit_profile_content(text,text,text,text,text),
  interoom_private.set_campus_sharing(uuid,boolean), interoom_private.list_blocked_members(integer) to authenticated;

commit;
