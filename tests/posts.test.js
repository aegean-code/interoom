import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadFeedPage } from '../src/posts.js';

function fixture(respond) {
  const calls = [];
  const client = createClient('https://test.example', 'public-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      assert.equal(new URL(input).pathname, '/rest/v1/rpc/post_feed_with_badges');
      assert.equal(init.method, 'POST');
      calls.push(JSON.parse(init.body));
      return respond(init);
    } },
  });
  return { client, calls };
}

test('feed requests cards, counts, saved state and media in one server request', async () => {
  const rows = [
    { id: 'ranked-b', profile: { username: 'test_user' }, replyCount: 2, reactionCount: 3, liked: true,
      saved: false, post_images: [{ id: 'photo', position: 1 }] },
    { id: 'ranked-a', profile: null, replyCount: 0, reactionCount: 0, liked: false, saved: true, post_images: [] },
  ];
  const { client, calls } = fixture(() => Response.json(rows));
  const result = await loadFeedPage(client, 'study-lounge', { filter: 'joined', sort: 'popular', page: 0 });
  assert.deepEqual(result, rows);
  assert.deepEqual(calls, [{
    filter_room: 'study-lounge', scope: 'joined', sort_order: 'popular', search_text: null,
    page_number: 0, target_post: null, before_at: null, before_post: null,
  }]);
});

test('feed keeps the exact Campus room and post together on deep links', async () => {
  const { client, calls } = fixture(() => Response.json([]));
  await loadFeedPage(client, 'campus-private', { filter: 'recent', sort: 'latest', page: 0, postId: 'earlier-post' });
  assert.equal(calls[0].filter_room, 'campus-private');
  assert.equal(calls[0].target_post, 'earlier-post');
});

test('search preserves bookmark scope, sort order and server pagination', async () => {
  const { client, calls } = fixture(() => Response.json([]));
  await loadFeedPage(client, 'general', { term: 'CaLC', filter: 'saved', sort: 'relevance', page: 2 });
  assert.equal(calls[0].search_text, 'CaLC');
  assert.equal(calls[0].scope, 'saved');
  assert.equal(calls[0].sort_order, 'relevance');
  assert.equal(calls[0].page_number, 2);
});

test('Latest sends the cursor and lets superseded requests be cancelled', async () => {
  const controller = new AbortController();
  const { client, calls } = fixture(init => {
    assert.equal(init.signal, controller.signal);
    return Response.json([]);
  });
  await loadFeedPage(client, null, { filter: 'recent', sort: 'latest', page: 1,
    cursor: { id: 'post-a', created_at: '2026-12-05T00:00:00Z' }, signal: controller.signal });
  assert.equal(calls[0].before_post, 'post-a');
  assert.equal(calls[0].before_at, '2026-12-05T00:00:00Z');
});

test('feed errors remain errors instead of looking like empty results', async () => {
  const { client, calls } = fixture(() => Response.json({ code: '42501', message: 'Permission denied' }, { status: 403 }));
  await assert.rejects(loadFeedPage(client, null, { filter: 'recent', sort: 'latest', page: 0 }), { code: '42501' });
  assert.equal(calls.length, 1);
});
