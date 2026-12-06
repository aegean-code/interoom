begin;

create table interoom_private.member_invites (
  inviter_id uuid primary key references auth.users(id) on delete cascade,
  code uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table interoom_private.member_referrals (
  invitee_id uuid primary key references auth.users(id) on delete cascade,
  inviter_id uuid not null references interoom_private.member_invites(inviter_id) on delete cascade,
  email_digest bytea not null unique,
  created_at timestamptz not null default now(),
  check (inviter_id <> invitee_id)
);
create index member_referrals_inviter_idx on interoom_private.member_referrals(inviter_id);
alter table interoom_private.member_invites enable row level security;
alter table interoom_private.member_referrals enable row level security;
revoke all on interoom_private.member_invites, interoom_private.member_referrals from public, anon, authenticated;

create function interoom_private.registration_save_invited(
  display_name text, next_username text, country_code text, institution_id uuid,
  institution_name text, institution_kind text, institution_city text, institution_campus text,
  share_campus boolean, invite_code uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  candidate_email text;
  registered_at timestamptz;
  inviter uuid;
begin
  -- Same lock as registration_save. A concurrent ordinary signup wins or loses
  -- this lock before we decide whether this is the first completed registration.
  select lower(trim(u.email)), u.created_at into candidate_email, registered_at
  from auth.users u where u.id = actor for no key update;

  if not interoom_private.registration_allowed()
    and registered_at >= now() - interval '30 days' then
    select i.inviter_id into inviter from interoom_private.member_invites i
    join auth.users owner on owner.id = i.inviter_id
    where i.code = invite_code and i.created_at <= registered_at and i.inviter_id <> actor
      and owner.deleted_at is null and owner.email_confirmed_at is not null
      and not interoom_private.dm_blocked(i.inviter_id)
    for key share of i;
  end if;

  perform interoom_private.registration_save($1,$2,$3,$4,$5,$6,$7,$8,$9);
  if inviter is not null and candidate_email <> '' then
    -- Treat Gmail aliases as the same address. Other providers may treat dots
    -- and plus signs as meaningful, so keep their confirmed addresses intact.
    if split_part(candidate_email, '@', 2) in ('gmail.com','googlemail.com') then
      candidate_email := replace(split_part(split_part(candidate_email,'@',1),'+',1),'.','') || '@gmail.com';
    end if;
    insert into interoom_private.member_referrals(invitee_id, inviter_id, email_digest)
    values (actor, inviter, sha256(convert_to(candidate_email, 'UTF8'))) on conflict do nothing;
  end if;
end;
$$;

create function interoom_private.member_invitation_dashboard() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  own_code uuid;
  successful integer;
begin
  if not interoom_private.dm_is_member() then
    raise exception 'Finish registration to invite friends.' using errcode = '42501';
  end if;
  insert into interoom_private.member_invites (inviter_id) values (actor) on conflict do nothing;
  select i.code into own_code from interoom_private.member_invites i where i.inviter_id = actor;
  select count(*) into successful from interoom_private.member_referrals r
  join public.student_verifications v on v.user_id = r.invitee_id
  join auth.users u on u.id = r.invitee_id and u.deleted_at is null and u.email_confirmed_at is not null
  where r.inviter_id = actor and not interoom_private.dm_blocked(r.invitee_id);
  return jsonb_build_object('code', own_code, 'successful', successful);
end;
$$;

create function interoom_private.member_invitation_admin_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform interoom_private.trust_require_admin();
  return (select jsonb_build_object('registrations', count(*), 'successful', count(v.user_id))
    from interoom_private.member_referrals r
    join auth.users u on u.id = r.invitee_id and u.deleted_at is null and u.email_confirmed_at is not null
    left join public.student_verifications v on v.user_id = r.invitee_id);
end;
$$;

create function public.registration_save_invited(
  display_name text, next_username text, country_code text, institution_id uuid,
  institution_name text, institution_kind text, institution_city text, institution_campus text,
  share_campus boolean, invite_code uuid
) returns void language sql security invoker set search_path = '' as $$
  select interoom_private.registration_save_invited($1,$2,$3,$4,$5,$6,$7,$8,$9,$10);
$$;
create function public.member_invitation_dashboard() returns jsonb
language sql security invoker set search_path = '' as $$
  select interoom_private.member_invitation_dashboard();
$$;
create function public.member_invitation_admin_summary() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.member_invitation_admin_summary();
$$;

revoke all on function interoom_private.registration_save_invited(text,text,text,uuid,text,text,text,text,boolean,uuid),
  public.registration_save_invited(text,text,text,uuid,text,text,text,text,boolean,uuid),
  interoom_private.member_invitation_dashboard(), public.member_invitation_dashboard(),
  interoom_private.member_invitation_admin_summary(), public.member_invitation_admin_summary()
from public, anon, authenticated;
grant execute on function interoom_private.registration_save_invited(text,text,text,uuid,text,text,text,text,boolean,uuid),
  public.registration_save_invited(text,text,text,uuid,text,text,text,text,boolean,uuid),
  interoom_private.member_invitation_dashboard(), public.member_invitation_dashboard(),
  interoom_private.member_invitation_admin_summary(), public.member_invitation_admin_summary()
to authenticated;

commit;
