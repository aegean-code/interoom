begin;

set local lock_timeout = '5s';

-- Membership is an optional personal preference for an existing room.
create table public.room_memberships (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  room_id text not null references public.rooms(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, room_id)
);
create index room_memberships_room_idx on public.room_memberships (room_id);

create table public.post_bookmarks (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index post_bookmarks_post_idx on public.post_bookmarks (post_id);

alter table public.room_memberships enable row level security;
alter table public.post_bookmarks enable row level security;
revoke all on public.room_memberships, public.post_bookmarks from public, anon, authenticated;
grant select, delete on public.room_memberships, public.post_bookmarks to authenticated;
grant insert (room_id) on public.room_memberships to authenticated;
grant insert (post_id) on public.post_bookmarks to authenticated;

create policy room_memberships_select_own on public.room_memberships for select to authenticated
  using (user_id = (select auth.uid()));
create policy room_memberships_join_own on public.room_memberships for insert to authenticated
  with check (user_id = (select auth.uid()) and (select interoom_private.dm_is_member()));
create policy room_memberships_leave_own on public.room_memberships for delete to authenticated
  using (user_id = (select auth.uid()));

create policy post_bookmarks_select_own on public.post_bookmarks for select to authenticated
  using (user_id = (select auth.uid()));
create policy post_bookmarks_save_own on public.post_bookmarks for insert to authenticated
  with check (user_id = (select auth.uid()) and (select interoom_private.dm_is_member())
    and exists (select 1 from public.posts p where p.id = post_bookmarks.post_id));
create policy post_bookmarks_remove_own on public.post_bookmarks for delete to authenticated
  using (user_id = (select auth.uid()));

comment on table public.room_memberships is 'Private room subscriptions. Existing room access does not depend on membership.';
comment on table public.post_bookmarks is 'Private saved post references. The posts policies control content visibility.';

commit;
