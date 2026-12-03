begin;

set local lock_timeout = '5s';

create table interoom_private.school_email_domains (
  domain text primary key,
  school text not null,
  eligibility_criteria text not null,
  active boolean not null,
  version integer not null default 1
);
alter table interoom_private.school_email_domains enable row level security;
revoke all on interoom_private.school_email_domains from public, anon, authenticated;

alter table interoom_private.verification_requests
  add column school_email_domain text references interoom_private.school_email_domains(domain),
  add column school_email_verified_at timestamptz,
  add column school_email_fingerprint bytea,
  add constraint verification_school_email_evidence check (
    (school_email_domain is null) = (school_email_verified_at is null)
    and (school_email_domain is null) = (school_email_fingerprint is null)
  );
create index verification_requests_school_email_domain_idx
  on interoom_private.verification_requests(school_email_domain)
  where school_email_domain is not null;

-- Resolve ownership from Auth's confirmed account email. Profile text, submitted
-- addresses and user-editable claims are never used as proof.
-- Auth can replace the email without changing its confirmation timestamp, so
-- bind each request to a private fingerprint of the original account address.
create function interoom_private.student_confirmed_school_email(member_id uuid, request_id uuid default null)
returns table (domain text, eligibility_criteria text, domain_version integer, verified_at timestamptz, fingerprint bytea)
language sql stable security invoker set search_path = '' as $$
  select d.domain, d.eligibility_criteria, d.version, u.email_confirmed_at,
    sha256(convert_to(request_id::text || ':' || lower(u.email), 'UTF8'))
  from auth.users u
  join public.profiles p on p.id = u.id
  join interoom_private.school_email_domains d
    on d.domain = lower(substring(u.email from '@([^@]+)$'))
    and lower(d.school) = lower(trim(p.school))
  where u.id = member_id and d.active and u.email_confirmed_at is not null
    and u.deleted_at is null and not coalesce(u.is_anonymous, false);
$$;
revoke all on function interoom_private.student_confirmed_school_email(uuid, uuid) from public, anon, authenticated;

create or replace function interoom_private.student_verification_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
begin
  return jsonb_build_object(
    'school', (select school from public.profiles where id = actor),
    'badge', (select to_jsonb(v) - 'user_id' from public.student_verifications v where user_id = actor),
    'request', (select to_jsonb(r) - 'user_id' - 'reviewer_id' - 'school_email_fingerprint' from interoom_private.verification_requests r
      where user_id = actor order by created_at desc, id limit 1),
    'school_email_option', (
      select jsonb_build_object('domain', e.domain, 'eligibility_criteria', e.eligibility_criteria)
      from interoom_private.student_confirmed_school_email(actor) e
    )
  );
end;
$$;

create function interoom_private.student_request_school_email_verification(explanation text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.dm_require_member();
  request_id uuid;
  evidence record;
begin
  -- The existing request routine locks the profile and enforces the shared
  -- pending-request rule and daily quota. Rejecting the proof rolls it back.
  request_id := interoom_private.student_request_verification('', explanation);
  select * into evidence from interoom_private.student_confirmed_school_email(actor, request_id);
  if not found then
    raise exception 'Your confirmed account email does not match an approved domain for this school.' using errcode = '22023';
  end if;
  update interoom_private.verification_requests
  set school_email_domain = evidence.domain, school_email_verified_at = evidence.verified_at,
    school_email_fingerprint = evidence.fingerprint
  where id = request_id;
  return request_id;
end;
$$;

create function interoom_private.trust_school_email_domains(page_number integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform interoom_private.trust_require_admin();
  if page_number is null or page_number not between 0 and 100000 then
    raise exception 'Invalid page.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.domain)
      from (
        select * from interoom_private.school_email_domains
        order by domain limit 25 offset page_number::bigint * 25
      ) d
    ), '[]'::jsonb),
    'total', (select count(*) from interoom_private.school_email_domains)
  );
end;
$$;

create function interoom_private.trust_save_school_email_domain(
  domain_name text, school_name text, eligibility_criteria text, is_active boolean, expected_version integer
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  normalized_domain text := lower(trim(domain_name));
  saved interoom_private.school_email_domains;
begin
  perform interoom_private.trust_require_admin();
  if normalized_domain is null or char_length(normalized_domain) > 253
    or normalized_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
    or school_name is null or char_length(trim(school_name)) not between 2 and 120
    or eligibility_criteria is null or char_length(trim(eligibility_criteria)) not between 10 and 1000
    or is_active is null then
    raise exception 'Enter a valid school domain, school name, and eligibility criteria.' using errcode = '22023';
  end if;
  if expected_version is null then
    insert into interoom_private.school_email_domains(domain, school, eligibility_criteria, active)
    values (normalized_domain, trim(school_name), trim(eligibility_criteria), is_active)
    returning * into saved;
  else
    update interoom_private.school_email_domains d
    set school = trim(school_name),
      eligibility_criteria = trim(trust_save_school_email_domain.eligibility_criteria),
      active = is_active, version = d.version + 1
    where d.domain = normalized_domain and d.version = expected_version
    returning * into saved;
  end if;
  if not found then
    raise exception 'The domain changed. Refresh and try again.' using errcode = '40001';
  end if;
  return to_jsonb(saved);
end;
$$;

create function interoom_private.student_review_verification_with_evidence(
  request_id uuid, expected_version integer, decision text, review_note text,
  school_email_approval boolean, criteria_confirmed boolean, expected_domain_version integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := interoom_private.trust_require_admin();
  target interoom_private.verification_requests;
  current_school text;
  target_user uuid;
begin
  if decision is null or decision not in ('approve', 'reject', 'revoke')
    or review_note is null or char_length(trim(review_note)) not between 5 and 1000 then
    raise exception 'Choose a decision and add a 5–1000 character review note.' using errcode = '22023';
  end if;
  select user_id into target_user from interoom_private.verification_requests where id = request_id;
  if target_user = actor then
    raise exception 'Another admin must review your verification.' using errcode = '42501';
  end if;
  select trim(school) into current_school from public.profiles where id = target_user for update;
  select * into target from interoom_private.verification_requests where id = request_id for update;
  if not found or target.version is distinct from expected_version then
    raise exception 'The request changed. Refresh and try again.' using errcode = '40001';
  end if;
  if (decision in ('approve', 'reject') and target.status <> 'pending')
    or (decision = 'revoke' and target.status <> 'approved') then
    raise exception 'This decision is no longer available.' using errcode = '22023';
  end if;
  if decision = 'approve' then
    if current_school is distinct from target.school or not exists (
      select 1 from auth.users u where u.id = target.user_id and u.email_confirmed_at is not null
        and u.deleted_at is null and not coalesce(u.is_anonymous, false)
    ) then
      raise exception 'The member’s school or account changed. Ask for a new request.' using errcode = '22023';
    end if;
    if (target.school_email_domain is not null) is distinct from school_email_approval then
      raise exception 'Use the approval action for this request’s evidence.' using errcode = '22023';
    end if;
    if school_email_approval then
      if criteria_confirmed is distinct from true or expected_domain_version is null then
        raise exception 'Confirm that the member meets the school’s current eligibility criteria.' using errcode = '22023';
      end if;
      -- Preserve the verification lock order without waiting on an Auth write
      -- that could also need the profile row, such as an account deletion.
      begin
        perform 1 from auth.users u where u.id = target.user_id for share nowait;
      exception when lock_not_available then
        raise exception 'The member’s account is changing. Refresh and review again.' using errcode = '40001';
      end;
      -- Hold the domain version through the decision to serialize policy edits.
      perform 1 from interoom_private.school_email_domains d
      where d.domain = target.school_email_domain for share;
      if not exists (
        select 1 from interoom_private.student_confirmed_school_email(target.user_id, target.id) e
        where e.domain = target.school_email_domain and e.domain_version = expected_domain_version
          and e.verified_at = target.school_email_verified_at and e.fingerprint = target.school_email_fingerprint
      ) then
        raise exception 'The school email proof or eligibility criteria changed. Refresh and review again.' using errcode = '40001';
      end if;
    end if;
    insert into public.student_verifications(user_id, school) values (target.user_id, target.school);
  elsif decision = 'revoke' then
    delete from public.student_verifications where user_id = target.user_id;
  end if;
  update interoom_private.verification_requests r
  set status = case decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'revoked' end,
    version = r.version + 1, reviewer_id = actor, reviewed_at = clock_timestamp(),
    review_note = trim(student_review_verification_with_evidence.review_note)
  where id = request_id;
  insert into interoom_private.trust_review_events(entity, entity_id, actor_id, action, note)
  values ('verification', request_id, actor, decision, trim(review_note));
end;
$$;

create or replace function interoom_private.student_review_verification(
  request_id uuid, expected_version integer, decision text, review_note text
) returns void
language sql security definer set search_path = '' as $$
  select interoom_private.student_review_verification_with_evidence($1, $2, $3, $4, false, false, null);
$$;

create function interoom_private.student_review_school_email_verification(
  request_id uuid, expected_version integer, review_note text, criteria_confirmed boolean, expected_domain_version integer
) returns void
language sql security definer set search_path = '' as $$
  select interoom_private.student_review_verification_with_evidence($1, $2, 'approve', $3, true, $4, $5);
$$;
revoke all on function interoom_private.student_review_verification_with_evidence(uuid, integer, text, text, boolean, boolean, integer)
  from public, anon, authenticated;

create or replace function interoom_private.trust_admin_queue(
  queue_kind text, status_filter text default 'pending', page_number integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  perform interoom_private.trust_require_admin();
  if queue_kind is null or queue_kind not in ('verification','report') or status_filter is null
    or (queue_kind = 'verification' and status_filter not in ('pending','approved','rejected','cancelled','revoked','all'))
    or (queue_kind = 'report' and status_filter not in ('pending','resolved','dismissed','all'))
    or page_number is null or page_number < 0 or page_number > 100000 then
    raise exception 'Invalid queue.' using errcode = '22023';
  end if;
  if queue_kind = 'verification' then
    with matching as materialized (
      select * from interoom_private.verification_requests where status_filter = 'all' or status = status_filter
    ), page as (
      select * from matching order by created_at, id limit 25 offset page_number::bigint * 25
    ), items as (
      select r.*, p.name, case when r.school_email_domain is null then u.email end as email,
        p.school as current_school, e.eligibility_criteria as school_email_eligibility_criteria,
        e.domain_version as school_email_domain_version,
        (select coalesce(jsonb_agg(to_jsonb(history) - 'entity' - 'entity_id' order by history.id), '[]'::jsonb)
          from interoom_private.trust_review_events history where entity = 'verification' and entity_id = r.id) as history
      from page r
      join public.profiles p on p.id = r.user_id
      join auth.users u on u.id = r.user_id
      left join lateral interoom_private.student_confirmed_school_email(r.user_id, r.id) e
        on e.domain = r.school_email_domain and e.verified_at = r.school_email_verified_at
        and e.fingerprint = r.school_email_fingerprint
    )
    select jsonb_build_object('items', coalesce((select jsonb_agg(to_jsonb(i) - 'school_email_fingerprint'
      order by i.created_at, i.id) from items i), '[]'::jsonb),
      'total', (select count(*) from matching)) into result;
  else
    with matching as materialized (select * from interoom_private.moderation_cases where status_filter='all' or status=status_filter),
    items as (select r.*,author.name as author_name,reporter.name as reporter_name,
      case r.kind when 'post' then p.id is not null when 'reply' then x.id is not null when 'message' then m.id is not null else false end as content_available,
      coalesce(p.moderated,x.moderated,m.moderated,false) as hidden,
      (select coalesce(jsonb_agg(to_jsonb(e)-'entity'-'entity_id' order by e.id),'[]'::jsonb) from interoom_private.trust_review_events e where entity='report' and entity_id=r.id) as history
      from matching r left join public.profiles author on author.id=r.author_id left join public.profiles reporter on reporter.id=r.reporter_id
      left join public.posts p on r.kind='post' and p.id=r.target_id left join public.replies x on r.kind='reply' and x.id=r.target_id
      left join public.messages m on r.kind='message' and m.id=r.target_id
      order by r.created_at,r.id limit 25 offset page_number::bigint*25)
    select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from items i),'[]'::jsonb),'total',(select count(*) from matching)) into result;
  end if;
  return result;
end;
$$;

create function public.student_request_school_email_verification(explanation text) returns uuid
language sql security invoker set search_path = '' as $$
  select interoom_private.student_request_school_email_verification($1);
$$;
create function public.student_review_school_email_verification(
  request_id uuid, expected_version integer, review_note text, criteria_confirmed boolean, expected_domain_version integer
) returns void
language sql security invoker set search_path = '' as $$
  select interoom_private.student_review_school_email_verification($1, $2, $3, $4, $5);
$$;
create function public.trust_school_email_domains(page_number integer) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select interoom_private.trust_school_email_domains($1);
$$;
create function public.trust_save_school_email_domain(
  domain_name text, school_name text, eligibility_criteria text, is_active boolean, expected_version integer
) returns jsonb
language sql security invoker set search_path = '' as $$
  select interoom_private.trust_save_school_email_domain($1, $2, $3, $4, $5);
$$;

revoke all on function public.student_request_school_email_verification(text),
  interoom_private.student_request_school_email_verification(text),
  public.student_review_school_email_verification(uuid, integer, text, boolean, integer),
  interoom_private.student_review_school_email_verification(uuid, integer, text, boolean, integer),
  public.trust_school_email_domains(integer), interoom_private.trust_school_email_domains(integer),
  public.trust_save_school_email_domain(text, text, text, boolean, integer),
  interoom_private.trust_save_school_email_domain(text, text, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.student_request_school_email_verification(text),
  interoom_private.student_request_school_email_verification(text),
  public.student_review_school_email_verification(uuid, integer, text, boolean, integer),
  interoom_private.student_review_school_email_verification(uuid, integer, text, boolean, integer),
  public.trust_school_email_domains(integer), interoom_private.trust_school_email_domains(integer),
  public.trust_save_school_email_domain(text, text, text, boolean, integer),
  interoom_private.trust_save_school_email_domain(text, text, text, boolean, integer)
  to authenticated;

commit;
