// Ask the World is only a curated reference to an existing public discussion.
// The backend guards reading with post RLS and editing with admin membership.
export function createWorldQuestionApi(client) {
  async function rpc(name, args = {}) {
    if (!client) throw new Error('Connection unavailable.');
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }
  return {
    current: () => rpc('current_world_question'),
    feature: postId => rpc('set_world_question', { target_post: postId ?? null }),
  };
}
