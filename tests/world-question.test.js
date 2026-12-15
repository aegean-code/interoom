import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createWorldQuestionApi } from '../src/world-question-api.js';

test('Ask the World reads only the featured public discussion through its guarded API', async () => {
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: name === 'current_world_question'
      ? { post_id: 'published-post', room_id: 'culture-exchange' } : null, error: null };
  } };
  const api = createWorldQuestionApi(client);
  assert.deepEqual(await api.current(), { post_id: 'published-post', room_id: 'culture-exchange' });
  await api.feature('published-post');
  await api.feature(null);
  assert.deepEqual(calls, [
    { name: 'current_world_question', args: {} },
    { name: 'set_world_question', args: { target_post: 'published-post' } },
    { name: 'set_world_question', args: { target_post: null } },
  ]);
});

test('Ask the World propagates server denial and never supplies an admin role from the client', async () => {
  const error = { code: '42501', message: 'Admin only' };
  const api = createWorldQuestionApi({ rpc: async () => ({ data: null, error }) });
  await assert.rejects(api.feature('not-authorized'), e => e === error);
});

test('feature SQL reuses public posts, guards admins and preserves reader-side post RLS', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261215175500_world_question_feature.sql', import.meta.url), 'utf8');
  assert.match(sql, /references public\.posts\(id\) on delete cascade/);
  assert.match(sql, /alter table public\.world_question_feature enable row level security/);
  assert.match(sql, /for select to authenticated using/);
  assert.match(sql, /security invoker/);
  assert.match(sql, /is_community_admin\(\)/);
  assert.match(sql, /dm_require_member\(\)/);
  assert.match(sql, /p\.room_id in \('general','study-lounge','university-careers','life-abroad','culture-exchange'\)/);
  assert.match(sql, /revoke all on function public\.current_world_question/);
  assert.doesNotMatch(sql, /insert into public\.posts/i);
  assert.doesNotMatch(sql, /delete from public\.posts/i);
});

test('homepage and public discussion entrypoints expose the spotlight', async () => {
  const main = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /<WorldQuestion member=\{canMessage\}/);
  assert.match(main, /actions\.admin && !campus && !studyGroup/);
  assert.match(main, /featureWorldQuestion\(post\.id\)/);
});
