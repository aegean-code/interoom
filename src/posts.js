export const postFeedPageSize = 30;

export async function loadFeedPage(client, roomId, { term, filter, sort, page, postId, cursor, signal }) {
  const request = client.rpc('post_feed_with_badges', {
    filter_room: roomId,
    scope: filter,
    sort_order: sort,
    search_text: term || null,
    page_number: page,
    target_post: postId || null,
    before_at: cursor?.created_at ?? null,
    before_post: cursor?.id ?? null,
  });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return data;
}
