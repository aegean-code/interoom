begin;

-- Install before the frontend switches away from the readable school column.
create function public.own_profile_school() returns text
language sql stable security definer set search_path = '' as $$
  select school from public.profiles where id = (select auth.uid());
$$;
revoke all on function public.own_profile_school() from public, anon, authenticated;
grant execute on function public.own_profile_school() to authenticated;

commit;
