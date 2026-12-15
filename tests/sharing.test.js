import test from 'node:test';
import assert from 'node:assert/strict';
import { discussionUrl } from '../src/sharing.js';
import { currentRoute } from '../src/routing.js';

const post = { id: '123e4567-e89b-12d3-a456-426614174000', room_id: 'culture-exchange' };

test('production discussion links canonicalize subdomains and deep-link to the correct post', () => {
  const url = discussionUrl(post, new URL('https://study.interoom.org/'));
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://www.interoom.org');
  assert.equal(parsed.searchParams.get('room'), 'culture-exchange');
  assert.equal(parsed.searchParams.get('post'), post.id);
  assert.deepEqual(currentRoute(parsed), { roomId: 'culture-exchange', view: 'posts', postId: post.id });
});

test('previews share their preview origin, not production', () => {
  const url = new URL(discussionUrl(post, new URL('https://preview.example/')));
  assert.equal(url.origin, 'https://preview.example');
  assert.equal(url.searchParams.get('room'), post.room_id);
});

test('incomplete discussions do not produce a broken link', () => {
  assert.equal(discussionUrl(null, new URL('https://www.interoom.org')), null);
  assert.equal(discussionUrl({ room_id: 'general' }, new URL('https://www.interoom.org')), null);
});
