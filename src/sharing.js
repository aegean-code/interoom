import { roomUrl, isInteroomHost } from './routing.js';

export function discussionUrl(post, location) {
  if (!post?.id || !post?.room_id) return null;
  const original = location ?? (typeof window !== 'undefined' ? window.location : null);
  if (!original) return null;
  const source = isInteroomHost(original.hostname)
    ? { origin: 'https://www.interoom.org', hostname: 'www.interoom.org' } : original;
  return roomUrl(post.room_id, 'posts', source, false, null, post.id);
}
