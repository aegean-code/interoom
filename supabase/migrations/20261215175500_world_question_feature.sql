begin;

-- Ask the World highlights ONE already-published public discussion.
-- It intentionally reuses the existing post/reply/vote/report/moderation
-- infrastructure instead of collecting a second copy of student responses.
create table public.world_question_feature (
  slot smallint primary key default 1 check (slot = 1),
  post_id uuid not null references public.posts(id) on delete cascade,
  featured_by uuid references auth.users(id) on delete set null,
  featured_at timestamptz not null default clock_timestamp()
);

alter table public.world_question_feature enable row level security;
revoke all on public.world_question_feature from public, anon, authenticated;
grant select on public.world_question_feature to authenticated;

-- The post relation has its own RLS: registration, moderation, campus scope,
-- author blocking and related privacy rules still apply to readers.
create policy world_question_visible_post on public.world_question_feature
for select to authenticated using (
  exists (
    select 1 from public.posts p where p.id = world_question_feature.post_id
      and not p.moderated
      and p.room_id in ('general','study-lounge','university-careers','life-abroad','culture-exchange')
  )
);

create function public.current_world_question()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select (
    select jsonb_build_object(
      'post_id',p.id,
      'room_id',p.room_id,
      'title',p.title,
      'excerpt',left(p.body,360),
      'featured_at',f.featured_at
    )
    from public.world_question_feature f
    join public.posts p on p.id = f.post_id
    where not p.moderated
      and p.room_id in ('general','study-lounge','university-careers','life-abroad','culture-exchange')
    limit 1
  );
$$;

-- Keep the privileged writer in an unexposed schema and verify actual
-- admin membership on every call; frontend controls are not authorization.
create function interoom_private.set_world_question(target_post uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  perform interoom_private.dm_require_member();
  if not public.is_community_admin() then
    raise exception 'Only community admins may feature a discussion.'
      using errcode = '42501';
  end if;

  if target_post is null then
    delete from public.world_question_feature where slot = 1;
    return;
  end if;

  if not exists (
    select 1 from public.posts p
    where p.id = target_post and not p.moderated
      and p.room_id in ('general','study-lounge','university-careers','life-abroad','culture-exchange')
  ) then
    raise exception 'Choose an available public-room discussion.'
      using errcode = '22023';
  end if;

  insert into public.world_question_feature(slot,post_id,featured_by,featured_at)
  values (1,target_post,(select auth.uid()),clock_timestamp())
  on conflict (slot) do update
  set post_id = excluded.post_id, featured_by = excluded.featured_by,
      featured_at = excluded.featured_at;
end;
$$;

create function public.set_world_question(target_post uuid)
returns void language sql volatile security invoker set search_path = '' as $$
  select interoom_private.set_world_question($1);
$$;

revoke all on function public.current_world_question(),
  public.set_world_question(uuid),
  interoom_private.set_world_question(uuid)
  from public, anon, authenticated;
grant execute on function public.current_world_question(),
  public.set_world_question(uuid),
  interoom_private.set_world_question(uuid) to authenticated;

commit;
