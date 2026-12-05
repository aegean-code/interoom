// Reactions also connect posts to profiles. Select the author foreign key
// explicitly so PostgREST does not confuse authors with people who reacted.
const feedFields = 'id,room_id,author_id,body,created_at,profile:profiles!posts_author_id_fkey(name,avatar_path,country,ambassadors(school),student_verifications(user_id)),replies(count),reactions(count)';

export const savedPostsPageSize = 60;

export async function loadPosts(client, roomId, userId, postId = null, { joinedRooms, savedPage, campus, publicRoomsOnly } = {}) {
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
