begin;

-- Match the Kosovo entry already present in the frontend's country dataset.
insert into interoom_private.social_globe_country_aliases (alias, code, label)
values ('xk', 'XK', 'Kosovo'), ('xkk', 'XK', 'Kosovo'), ('kosovo', 'XK', 'Kosovo')
on conflict (alias) do nothing;

create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  kind text not null check (kind in ('school', 'university')),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  city text not null check (char_length(city) between 2 and 100),
  campus text not null default '' check (char_length(campus) <= 100),
  listed boolean not null default false,
  submitted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.institutions enable row level security;
revoke all on public.institutions from public, anon, authenticated;
grant select (id, name, kind, country_code, city, campus) on public.institutions to anon, authenticated;
create policy institutions_read_listed on public.institutions for select to anon, authenticated using (listed);
create unique index institutions_campus_identity on public.institutions (
  country_code, kind, interoom_private.social_country_key(city),
  interoom_private.social_country_key(name), interoom_private.social_country_key(campus)
);
create index institutions_listed_country_name on public.institutions (country_code, name, id) where listed;
create index institutions_submitted_by on public.institutions (submitted_by, created_at) where submitted_by is not null;

-- Starter catalog of publicly documented institutions and campuses. Coordinate
-- review is independent of appearing in the registration picker.
insert into public.institutions (name, kind, country_code, city, campus, listed) values
  ('Bishkek International School', 'school', 'KG', 'Bishkek', '', true),
  ('American University of Central Asia', 'university', 'KG', 'Bishkek', '', true),
  ('University of Central Asia', 'university', 'KG', 'Naryn', 'Naryn campus', true),
  ('University of Central Asia', 'university', 'TJ', 'Khorog', 'Khorog campus', true),
  ('Yokohama International School', 'school', 'JP', 'Yokohama', 'Honmoku campus', true),
  ('UWC Atlantic College', 'school', 'GB', 'St Donat’s', 'St Donat’s Castle', true),
  ('Massachusetts Institute of Technology', 'university', 'US', 'Cambridge', '', true);

create function public.search_institutions(country text, search_text text default '')
returns table(id uuid, name text, kind text, country_code text, city text, campus text)
language sql stable security invoker set search_path = '' as $$
  select i.id, i.name, i.kind, i.country_code, i.city, i.campus
  from public.institutions i
  cross join lateral (select lower(trim(search_text)) as term) q
  where i.country_code = country and char_length(q.term) <= 120
    and (q.term = '' or strpos(lower(concat_ws(' ', i.name, i.city, i.campus)), q.term) > 0)
  order by i.name, i.city, i.campus, i.id
  limit 24;
$$;
revoke all on function public.search_institutions(text, text) from public, anon, authenticated;
grant execute on function public.search_institutions(text, text) to anon, authenticated;

create table interoom_private.registration_exemptions (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table interoom_private.profile_institutions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  institution_id uuid not null references public.institutions(id),
  share_campus boolean not null default false
);
create index profile_institutions_institution_idx on interoom_private.profile_institutions (institution_id, user_id);
alter table interoom_private.registration_exemptions enable row level security;
alter table interoom_private.profile_institutions enable row level security;
revoke all on interoom_private.registration_exemptions, interoom_private.profile_institutions from public, anon, authenticated;

-- Snapshot Auth identities as well as profiles, including users who have yet to
-- sign in or create a profile. Serialize the snapshot with Auth identity writes.
lock table auth.users in share row exclusive mode;
insert into interoom_private.registration_exemptions (user_id) select id from auth.users;

create function interoom_private.registration_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from interoom_private.registration_exemptions where user_id = (select auth.uid()))
    or exists (select 1 from interoom_private.profile_institutions pi join auth.users u on u.id = pi.user_id
      join public.profiles p on p.id = pi.user_id
      where pi.user_id = (select auth.uid()) and u.email_confirmed_at is not null
        and u.deleted_at is null and not coalesce(u.is_anonymous, false));
$$;

create or replace function interoom_private.dm_is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select interoom_private.registration_allowed() and exists (
    select 1 from auth.users u join public.profiles p on p.id = u.id
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
      and u.deleted_at is null and not coalesce(u.is_anonymous, false)
  );
$$;

-- Restrictive policies compose with the existing author, recipient and
-- moderation policies. Membership and bookmark tables also exist on hosted
-- Interoom and on the roadmap branch.
do $$
declare relation text;
begin
  foreach relation in array array['posts', 'replies', 'reactions', 'messages', 'reports',
    'ambassadors', 'student_verifications', 'room_memberships', 'post_bookmarks']
  loop
    if to_regclass('public.' || relation) is not null then
      execute format('create policy registration_complete on public.%I as restrictive for all to authenticated
        using ((select interoom_private.registration_allowed())) with check ((select interoom_private.registration_allowed()))', relation);
    end if;
  end loop;
end;
$$;

create policy profiles_registration_read on public.profiles as restrictive for select to authenticated
  using (id = (select auth.uid()) or (select interoom_private.registration_allowed()));
create policy profiles_registration_insert on public.profiles as restrictive for insert to authenticated
  with check ((select interoom_private.registration_allowed()));

-- Keep the legacy profile fields usable by existing consumers. A required
-- profile can change campus through the RPC, which saves both records together.
create function interoom_private.registration_check_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  linked public.institutions%rowtype;
  exempt boolean;
begin
  select i.* into linked from public.institutions i
  join interoom_private.profile_institutions pi on pi.institution_id = i.id where pi.user_id = new.id;
  if linked.id is not null and new.school = linked.name and exists (
    select 1 from interoom_private.social_globe_country_aliases a
    where a.code = linked.country_code and a.alias = interoom_private.social_country_key(new.country)
  ) then
    return new;
  end if;

  select exists (select 1 from interoom_private.registration_exemptions e where e.user_id = new.id) into exempt;
  if not exempt then
    raise exception 'Save the school and country together through registration.' using errcode = '42501';
  end if;
  if linked.id is not null then
    delete from interoom_private.profile_institutions where user_id = new.id;
  end if;
  return new;
end;
$$;

create trigger registration_check_profile before insert or update of school, country
on public.profiles for each row execute function interoom_private.registration_check_profile();

create function interoom_private.registration_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'required', not exists (select 1 from interoom_private.registration_exemptions where user_id = u.id),
    'complete', interoom_private.registration_allowed(),
    'institution', case when i.id is not null then
      jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind, 'country_code', i.country_code,
        'city', i.city, 'campus', i.campus, 'listed', i.listed, 'share_campus', pi.share_campus) end)
  from auth.users u
  left join interoom_private.profile_institutions pi on pi.user_id = u.id
  left join public.institutions i on i.id = pi.institution_id
  where u.id = (select auth.uid()) and u.deleted_at is null and not coalesce(u.is_anonymous, false);
$$;

create function interoom_private.registration_valid_name(value text, min_length integer, max_length integer)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(char_length(value) between min_length and max_length
    and value ~ '[[:alpha:]]'
    and regexp_replace(interoom_private.social_country_key(value), '[[:space:][:punct:]]', '', 'g')
      not in ('na', 'none', 'null', 'unknown', 'notspecified', 'notapplicable', 'noschool',
        'nouniversity', 'skip', 'test', 'testing', 'placeholder', 'tbd', 'asdf', 'qwerty', 'xxx', 'school', 'university', 'other'), false);
$$;

create function interoom_private.registration_save(
  display_name text, next_username text, country_code text, institution_id uuid,
  institution_name text, institution_kind text, institution_city text, institution_campus text, share_campus boolean
) returns void language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  actor uuid := auth.uid();
  selected_country_code text := upper(trim(country_code));
  country_label text;
  school_id uuid := institution_id;
  school_name text := trim(regexp_replace(institution_name, '[[:space:] ]+', ' ', 'g'));
  school_city text := trim(regexp_replace(institution_city, '[[:space:] ]+', ' ', 'g'));
  school_campus text := trim(regexp_replace(coalesce(institution_campus, ''), '[[:space:] ]+', ' ', 'g'));
  chosen public.institutions%rowtype;
begin
  -- A single identity serializes signup retries and concurrent institution edits.
  perform 1 from auth.users where id = actor and email_confirmed_at is not null and deleted_at is null
    and not coalesce(is_anonymous, false) for no key update;
  if not found then
    raise exception 'Confirm your email and sign in to finish registration.' using errcode = '42501';
  end if;

  select a.label into country_label from interoom_private.social_globe_country_aliases a
  where a.code = selected_country_code and a.alias = lower(selected_country_code);
  if country_label is null or share_campus is null or display_name is null
    or char_length(trim(display_name)) not between 2 and 40 then
    raise exception 'Check the required registration fields.' using errcode = '22023';
  end if;

  if school_id is null then
    if not interoom_private.registration_valid_name(school_name, 2, 120)
      or not interoom_private.registration_valid_name(school_city, 2, 100)
      or char_length(school_campus) > 100
      or institution_kind is null or institution_kind not in ('school', 'university') then
      raise exception 'Enter a valid institution and city.' using errcode = '22023';
    end if;

    select i.* into chosen from public.institutions i where i.country_code = selected_country_code and i.kind = institution_kind
      and interoom_private.social_country_key(i.name) = interoom_private.social_country_key(school_name)
      and interoom_private.social_country_key(i.city) = interoom_private.social_country_key(school_city)
      and interoom_private.social_country_key(i.campus) = interoom_private.social_country_key(school_campus);
    if not found then
      if (select count(*) from public.institutions where submitted_by = actor
        and created_at >= now() - interval '1 day') >= 5 then
        raise exception 'Too many institution submissions today.' using errcode = 'P0001';
      end if;
      insert into public.institutions (name, kind, country_code, city, campus, submitted_by)
      values (school_name, institution_kind, selected_country_code, school_city, school_campus, actor)
      on conflict do nothing returning * into chosen;
      if not found then
        select i.* into strict chosen from public.institutions i where i.country_code = selected_country_code and i.kind = institution_kind
          and interoom_private.social_country_key(i.name) = interoom_private.social_country_key(school_name)
          and interoom_private.social_country_key(i.city) = interoom_private.social_country_key(school_city)
          and interoom_private.social_country_key(i.campus) = interoom_private.social_country_key(school_campus);
      end if;
    end if;
  else
    select i.* into chosen from public.institutions i where i.id = school_id and i.country_code = selected_country_code
      and (i.listed or exists (
        select 1 from interoom_private.profile_institutions pi where pi.user_id = actor and pi.institution_id = i.id
      ));
    if not found then
      raise exception 'Choose an institution in the selected country.' using errcode = '22023';
    end if;
  end if;

  insert into interoom_private.profile_institutions (user_id, institution_id, share_campus)
  values (actor, chosen.id, registration_save.share_campus)
  on conflict (user_id) do update set institution_id = excluded.institution_id, share_campus = excluded.share_campus;

  insert into public.profiles (id, name, country, school, username)
  values (actor, trim(display_name), country_label, chosen.name, nullif(lower(trim(next_username)), ''))
  on conflict (id) do update set name = excluded.name, country = excluded.country, school = excluded.school, username = excluded.username;
end;
$$;

create function interoom_private.registration_save_optional(display_name text, next_username text, country_label text, school_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  perform 1 from auth.users where id = actor for no key update;
  if not found or not exists (select 1 from interoom_private.registration_exemptions where user_id = actor) then
    raise exception 'School and country are required for this account.' using errcode = '42501';
  end if;
  -- Preserve the original profile update when a legacy account clears its link.
  update public.profiles set name = display_name, username = next_username, country = country_label, school = school_name
  where id = actor;
  delete from interoom_private.profile_institutions where user_id = actor;
end;
$$;

create function public.registration_save_optional(display_name text, next_username text, country_label text, school_name text)
returns void language sql security invoker set search_path = '' as $$
  select interoom_private.registration_save_optional($1,$2,$3,$4);
$$;

revoke all on function interoom_private.registration_save_optional(text,text,text,text),
  public.registration_save_optional(text,text,text,text) from public, anon, authenticated;
grant execute on function interoom_private.registration_save_optional(text,text,text,text),
  public.registration_save_optional(text,text,text,text) to authenticated;

create function public.registration_status() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.registration_status();
$$;

create function public.registration_save(
  display_name text, next_username text, country_code text, institution_id uuid,
  institution_name text, institution_kind text, institution_city text, institution_campus text, share_campus boolean
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.registration_save($1,$2,$3,$4,$5,$6,$7,$8,$9);
$$;

revoke all on function interoom_private.registration_allowed(), interoom_private.registration_check_profile(),
  interoom_private.registration_valid_name(text, integer, integer),
  interoom_private.registration_status(), public.registration_status(),
  interoom_private.registration_save(text,text,text,uuid,text,text,text,text,boolean),
  public.registration_save(text,text,text,uuid,text,text,text,text,boolean)
from public, anon, authenticated;
grant execute on function interoom_private.registration_allowed(), interoom_private.registration_status(), public.registration_status(),
  interoom_private.registration_save(text,text,text,uuid,text,text,text,text,boolean),
  public.registration_save(text,text,text,uuid,text,text,text,text,boolean) to authenticated;

commit;
