// Reactions also connect posts to profiles. Select the author foreign key
// explicitly so PostgREST does not confuse authors with people who reacted.
const feedFields = 'id,room_id,author_id,title,body,created_at,profile:profiles!posts_author_id_fkey(name,avatar_path,country,ambassadors(school),student_verifications(user_id)),replies(count),reactions(count),post_images(id,position)';

export const savedPostsPageSize = 60;
export const searchPostsPageSize = 30;

export const postFeedPageSize = searchPostsPageSize;

export async function loadFeedPage(client, roomId, userId, { term, filter, sort, page, campus }) {
  const params = { filter_room: roomId, scope: filter, sort_order: sort, page_number: page };
  const { data: ids, error } = await (term
    ? client.rpc('search_post_ids', { ...params, search_text: term })
    : client.rpc('feed_post_ids', params));
  if (error) throw error;
  if (!ids.length) return [];
  const posts = await loadPosts(client, roomId, userId, null, { ids, campus });
  const byId = new Map(posts.map(post => [post.id, post]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}

export async function loadPosts(client, roomId, userId, postId = null, { joinedRooms, savedPage, campus, publicRoomsOnly, ids } = {}) {
  if (joinedRooms?.length === 0) return [];
  const saved = savedPage !== undefined;
  const fields = saved ? `${feedFields},bookmark:post_bookmarks!inner(post_id)` : campus ? `${feedFields},campus_pinned_at` : feedFields;
  let query = client.from('posts').select(fields);
  if (campus) query = query.order('campus_pinned_at', { ascending: false, nullsFirst: false });
  query = query.order('created_at', { ascending: false });
  if (saved) {
    const offset = savedPage * savedPostsPageSize;
    query = query.order('id', { ascending: false }).range(offset, offset + savedPostsPageSize);
  } else {
    query = query.limit(60);
  }
  if (ids) query = query.in('id', ids);
  if (joinedRooms) query = query.in('room_id', joinedRooms);
  if (publicRoomsOnly) query = query.not('room_id', 'like', 'campus-%');
  if (roomId) query = query.eq('room_id', roomId);
  if (postId) query = query.eq('id', postId);
  const { data: posts, error } = await query;
  if (error) throw error;
  if (!posts.length) return [];
  const { data: reactions, error: reactionError } = await client.from('reactions').select('post_id').eq('author_id', userId).in('post_id', posts.map(p => p.id));
  if (reactionError) throw reactionError;
  const liked = new Set(reactions.map(r => r.post_id));
  return posts.map(p => ({ ...p, liked: liked.has(p.id), reactionCount: p.reactions[0]?.count ?? 0, replyCount: p.replies[0]?.count ?? 0 }));
}
