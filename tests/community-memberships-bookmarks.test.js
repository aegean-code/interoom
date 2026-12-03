import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';

const db = new PGlite();
const id = n => `85000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const visiblePost = id(101);
const hiddenPost = id(102);

async function as(actor, sql, params = [], role = 'authenticated') {
  await db.exec(`begin; set local role ${role}`);
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [actor ? id(actor) : '']);
    const { rows } = await db.query(sql, params);
    await db.exec('commit');
    return rows;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

const join = (actor, room = 'general') => as(actor, 'insert into public.room_memberships (room_id) values ($1)', [room]);
const save = (actor, post = visiblePost) => as(actor, 'insert into public.post_bookmarks (post_id) values ($1)', [post]);
const denied = { code: '42501' };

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
  const files = (await readdir(dir)).filter(name => name.endsWith('.sql')).sort();
  const registration = files.findIndex(file => file.includes('required_registration'));
  for (const file of files.slice(0, registration)) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }

  for (const user of [1, 2, 3, 4, 5]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, is_anonymous)
      values ($1, $2, case when $3 then now() end, $4)`, [id(user), `room${user}@example.invalid`, user !== 3, user === 5]);
    if (user !== 4) await db.query('insert into public.profiles (id, name) values ($1, $2)', [id(user), `Fixture ${user}`]);
  }
  for (const file of files.slice(registration)) {
    await db.exec(await readFile(new URL(file, dir), 'utf8'));
  }
  await db.query(`insert into public.posts (id, author_id, room_id, body, moderated)
    values ($1, $3, 'general', 'Visible fixture post', false), ($2, $3, 'general', 'Hidden fixture post', true)`,
  [visiblePost, hiddenPost, id(2)]);
});

after(() => db.close());

test('joining and saving require a confirmed current profile and server-assigned ownership', async () => {
  for (const table of ['room_memberships', 'post_bookmarks']) {
    await assert.rejects(() => as(null, `select * from public.${table}`, [], 'anon'), denied);
  }
  for (const actor of [null, 3, 4, 5]) {
    await assert.rejects(() => join(actor), denied);
    await assert.rejects(() => save(actor), denied);
  }
  await assert.rejects(() => as(1, "insert into public.room_memberships (room_id, user_id) values ('general', $1)", [id(2)]), denied);
  await assert.rejects(() => as(1, 'insert into public.post_bookmarks (post_id, user_id) values ($1, $2)', [visiblePost, id(2)]), denied);
  await assert.rejects(() => as(1, "insert into public.room_memberships (room_id, created_at) values ('general', now())"), denied);
  await assert.rejects(() => as(1, 'insert into public.post_bookmarks (post_id, created_at) values ($1, now())', [visiblePost]), denied);
  await assert.rejects(() => join(1, 'unknown-room'), { code: '23503' });
  await assert.rejects(() => save(1, hiddenPost), denied);
  assert.deepEqual(await as(null, "select id from public.rooms where id = 'general'", [], 'anon'), [{ id: 'general' }]);
});

test('memberships are private, unique and optional for existing posting and chat', async () => {
  await join(1);
  await assert.rejects(() => join(1), { code: '23505' });
  assert.deepEqual(await as(1, 'select user_id, room_id from public.room_memberships'), [{ user_id: id(1), room_id: 'general' }]);
  assert.deepEqual(await as(2, 'select room_id from public.room_memberships'), []);
  assert.deepEqual(await as(2, "delete from public.room_memberships where room_id = 'general' returning room_id"), []);
  await assert.rejects(() => as(1, "update public.room_memberships set room_id = 'study-lounge'"), denied);
  assert.deepEqual(await as(1, "delete from public.room_memberships where room_id = 'general' returning room_id"), [{ room_id: 'general' }]);
  assert.equal((await as(1, "select id from public.posts where room_id = 'general'")).length, 1);
  assert.equal((await as(1, "insert into public.posts (room_id, body) values ('general', 'Post after leaving') returning id")).length, 1);
  assert.equal((await as(1, "insert into public.messages (room_id, body) values ('general', 'Chat after leaving') returning id")).length, 1);
});

test('bookmarks are private, unique and cannot surface moderated or removed posts', async () => {
  await save(1);
  await assert.rejects(() => save(1), { code: '23505' });
  assert.deepEqual(await as(1, 'select user_id, post_id from public.post_bookmarks'), [{ user_id: id(1), post_id: visiblePost }]);
  assert.deepEqual(await as(2, 'select post_id from public.post_bookmarks'), []);
  assert.deepEqual(await as(2, 'delete from public.post_bookmarks where post_id = $1 returning post_id', [visiblePost]), []);
  await assert.rejects(() => as(1, 'update public.post_bookmarks set post_id = $1', [hiddenPost]), denied);

  const savedPosts = 'select p.id from public.posts p join public.post_bookmarks b on b.post_id = p.id';
  assert.deepEqual(await as(1, savedPosts), [{ id: visiblePost }]);
  await db.query('update public.posts set moderated = true where id = $1', [visiblePost]);
  assert.deepEqual(await as(1, savedPosts), []);
  await assert.rejects(() => save(2), denied);
  assert.deepEqual(await as(1, 'delete from public.post_bookmarks where post_id = $1 returning post_id', [visiblePost]), [{ post_id: visiblePost }]);

  await db.query('update public.posts set moderated = false where id = $1', [visiblePost]);
  await save(1);
  assert.deepEqual(await as(2, 'delete from public.posts where id = $1 returning id', [visiblePost]), [{ id: visiblePost }]);
  assert.deepEqual(await as(1, 'select post_id from public.post_bookmarks'), []);
});
