import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';

const db = new PGlite();
const uuid = n => `84000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dayMs = 86_400_000;
let today;

const day = offset => new Date(Date.parse(today) + offset * dayMs).toISOString().slice(0, 10);
const at = (offset, time = '12:00:00') => `${day(offset)}T${time}Z`;

async function as(user, sql, args = [], role = 'authenticated') {
  await db.exec(`begin; set local role ${role}; set local time zone 'Pacific/Kiritimati'`);
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user ? uuid(user) : '']);
    const { rows } = await db.query(sql, args);
    await db.exec('commit');
    return rows[0]?.value;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

const rpc = (user, start, end, role) => as(user, 'select public.admin_analytics($1, $2) as value', [start, end], role);
const analytics = (start, end) => rpc(1, day(start), day(end));
const visit = (user, role) => as(user, 'select public.record_member_activity()', [], role);
const denied = { code: '42501' };
const invalid = { code: '22023' };

before(async () => {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz,
      created_at timestamptz default now(), deleted_at timestamptz, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create publication supabase_realtime;`);
  await db.exec(storageFixture);

  const dir = new URL('../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(dir)).filter(file => file.endsWith('.sql')).sort();
  const migration = migrations.find(file => file.endsWith('_admin_analytics.sql'));
  for (const file of migrations.slice(0, migrations.indexOf(migration))) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  today = (await db.query("select ((now() at time zone 'UTC')::date)::text as value")).rows[0].value;

  for (const [id, registered, country] of [
    [1, -60, 'Kyrgyzstan'], [2, -16, 'Kyrgyz Republic'], [3, -11, 'KG'], [4, -11, 'United States'],
    [5, -11, 'Hidden free-text location'], [6, -7, 'France'], [7, -3], [8, -1], [9, -2],
    [10, -2], [11, -90, ''],
  ]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, created_at, deleted_at, is_anonymous)
      values ($1, $2, $3, $4, $5, $6)`, [uuid(id), `fixture-${id}@example.invalid`, id === 8 ? null : at(registered),
      at(registered), id === 10 ? at(-1) : null, id === 9]);
    if (country !== undefined) await db.query('insert into public.profiles (id, name, country) values ($1, $2, $3)',
      [uuid(id), `Private fixture member ${id}`, country]);
  }
  await db.query('insert into interoom_private.admins (user_id) values ($1)', [uuid(1)]);
  for (const [index, actor, created] of [[101, 2, -15], [102, 5, -11], [103, 4, -10], [104, 1, -75], [105, 11, -20]]) {
    await db.query("insert into public.posts (id, room_id, author_id, body, created_at) values ($1, 'general', $2, 'Private fixture post', $3)",
      [uuid(index), uuid(actor), at(created)]);
  }
  await db.query("insert into public.replies (post_id, author_id, body, created_at) values ($1, $2, 'Private fixture reply', $3)",
    [uuid(101), uuid(2), at(-9)]);
  for (const [room, actor, created] of [['general', 3, at(-9, '23:59:59')], ['general', 4, at(-10)],
    ['study-lounge', 4, at(-1, '00:00:00')], ['general', 6, at(0, '00:00:00')]]) {
    await db.query("insert into public.messages (room_id, author_id, body, created_at) values ($1, $2, 'Private fixture room message', $3)",
      [room, uuid(actor), created]);
  }
  await db.query("insert into public.dm_conversations (id, user_low, user_high, created_by) values ($1, $2, $3, $2)",
    [uuid(201), uuid(3), uuid(4)]);
  await db.query(`insert into public.dm_messages (conversation_id, sender_id, client_nonce, body, created_at, deleted_at)
    values ($1, $2, $4, 'Private fixture direct message', $6, null), ($1, $3, $5, null, $7, $6)`,
  [uuid(201), uuid(4), uuid(3), uuid(202), uuid(203), at(-8), at(-9)]);

  await db.query('insert into public.student_verifications (user_id, school) values ($1, $2)', [uuid(3), 'Private fixture school']);
  await db.query(`insert into interoom_private.verification_requests (user_id, school, explanation, created_at)
    values ($1, 'Private fixture school', 'Private fixture evidence', $2)`, [uuid(3), at(-8)]);
  await db.query(`insert into interoom_private.moderation_cases (id, kind, target_id, reason, status, created_at)
    values ($1, 'post', $3, 'Private fixture reason', 'pending', $5),
      ($2, 'post', $4, 'Private fixture reason', 'resolved', $5)`, [uuid(301), uuid(302), uuid(101), uuid(102), at(-70)]);
  await db.query('insert into interoom_private.friend_request_events (actor_id, created_at) values ($1, $2)', [uuid(2), at(-9)]);
  for (const [id, low, high, status] of [[401, 2, 3, 'accepted'], [402, 3, 4, 'accepted'], [403, 4, 5, 'removed']]) {
    await db.query(`insert into public.friendships (id, user_low, user_high, requester_id, status, version, updated_at)
      values ($1, $2, $3, $4, $5, 2, $6)`, [uuid(id), uuid(low), uuid(high), uuid(status === 'removed' ? high : low), status, at(-7)]);
  }
  for (const [id, receiver, actor, created] of [[401, 2, 3, -7], [403, 5, 4, -8]]) {
    await db.query(`insert into public.notifications (recipient_id, actor_id, kind, event_key, created_at)
      values ($1, $2, 'friend_accepted', $3, $4)`, [uuid(receiver), uuid(actor), `friend_accepted:${uuid(id)}:2`, at(created)]);
  }
  await db.exec(await readFile(new URL(migration, dir), 'utf8'));
});

after(() => db.close());

test('analytics requires an active administrator and accepts only bounded UTC dates', async () => {
  await assert.rejects(() => rpc(2, today, today), denied);
  await assert.rejects(() => rpc(null, today, today, 'anon'), denied);
  await assert.rejects(() => as(2, 'select interoom_private.admin_analytics($1, $2)', [today, today]), denied);
  await assert.rejects(() => as(1, 'select * from interoom_private.analytics_visit_days'), denied);
  await assert.rejects(() => as(1, 'select * from interoom_private.analytics_friend_acceptances'), denied);
  for (const dates of [[null, today], [day(-366), today], [today, day(-1)], [today, day(1)], ['-infinity', today]]) {
    await assert.rejects(() => rpc(1, ...dates), invalid);
  }
  assert.equal((await analytics(-365, 0)).days.length, 366);
});

test('aggregates use stored events, fill empty dates and return no personal data', async () => {
  const result = await analytics(-16, -1);
  assert.equal(result.tracking_start, today);
  assert.deepEqual(result.totals, { registered_users: 9, verified_students: 1, posts: 5, pending_reports: 1, countries_represented: 3 });
  assert.deepEqual(result.countries, [{ country: 'Kyrgyzstan', members: 3 }, { country: 'Other countries', members: 2 }]);
  assert.deepEqual(result.rooms, [{ name: 'General', messages: 2 }, { name: 'Study Lounge', messages: 1 }]);
  assert.deepEqual(result.activity, { daily_active_users: 1, weekly_active_users: 2, monthly_active_users: 5, active_conversations: 1 });
  const byDay = Object.fromEntries(result.days.map(row => [row.day, row]));
  assert.deepEqual(byDay[day(-9)], { day: day(-9), registrations: 0, posts: 0, private_messages: 1,
    room_messages: 1, friend_requests: 1, friend_acceptances: 0, verification_requests: 0, active_users: 2 });
  assert.equal(byDay[day(-8)].friend_acceptances, 1);
  assert.equal(byDay[day(-8)].verification_requests, 1);
  assert.equal(byDay[day(-7)].friend_acceptances, 2);
  assert.equal(byDay[day(-2)].registrations, 0);
  assert.equal(byDay[day(-13)].active_users, 0);
  assert.equal(byDay[day(-1)].room_messages, 1);
  assert.doesNotMatch(JSON.stringify(result), /example\.invalid|Private fixture|Hidden free-text|84000000/);
});

test('retention is a post-registration return and requires seven complete days even when today is selected', async () => {
  assert.deepEqual((await analytics(-16, 0)).retention, { eligible_users: 4, returned_users: 3 });
  assert.deepEqual((await analytics(-11, -11)).retention, { eligible_users: 0, returned_users: 0 });
});

test('server records one visit per UTC day for each confirmed account, including before profile setup', async () => {
  for (const account of [null, 8, 9, 10]) await assert.rejects(() => visit(account), denied);
  await assert.rejects(() => visit(null, 'anon'), denied);
  await visit(7);
  await visit(7);
  assert.equal((await db.query('select day::text as day from interoom_private.analytics_visit_days where user_id = $1', [uuid(7)])).rows[0].day, today);
  assert.equal((await db.query('select count(*)::integer as total from interoom_private.analytics_visit_days')).rows[0].total, 1);
  const result = await analytics(0, 0);
  assert.equal(result.activity.daily_active_users, 2);
  assert.equal(result.activity.weekly_active_users, 3);
  assert.equal(result.activity.monthly_active_users, 7);
  assert.equal(result.days[0].active_users, 2);
});

test('friend acceptances are counted once and survive later removal', async () => {
  const action = (actor, peer, name) => as(actor, 'select public.social_friend_action($1, $2) as value', [uuid(peer), name]);
  await action(1, 2, 'request');
  await action(2, 1, 'accept');
  await action(2, 1, 'accept');
  await action(1, 2, 'remove');
  const { days: [current] } = await analytics(0, 0);
  assert.equal(current.friend_requests, 1);
  assert.equal(current.friend_acceptances, 1);
});
