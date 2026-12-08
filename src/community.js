import { createBrowserClient } from '@supabase/ssr';
import { isInteroomHost } from './routing';
import { loadFeedPage } from './posts';
import { loadOwnProfile } from './profiles';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createBrowserClient(url, key, {
  cookieOptions: {
    path: '/', sameSite: 'lax', secure: window.location.protocol === 'https:',
    ...(isInteroomHost(window.location.hostname) ? { domain: '.interoom.org' } : {}),
  },
}) : null;
const authors = 'profile:profiles(name,avatar_path,country,ambassadors(school),student_verifications(user_id))';
async function data(result) {
  if (result.error) throw result.error;
  return result.data;
}
export async function getProfile(id) {
  return loadOwnProfile(supabase, id);
}
export async function saveProfile(id, profile, exists) {
  if (exists) await data(await supabase.from('profiles').update(profile).eq('id', id));
  else await data(await supabase.from('profiles').insert({ id, ...profile }));
  return getProfile(id);
}
export function getFeedPage(roomId, options) {
  return loadFeedPage(supabase, roomId, options);
}
export async function publishPost({ requestId, roomId, title, body, images, poll }) {
  return data(await supabase.rpc(poll ? 'publish_poll' : 'publish_post', {
    request_id: requestId, target_room: roomId, title, body, image_ids: images,
    ...(poll ? { poll_options: poll.options, duration_hours: poll.duration } : {}),
  }));
}
export async function readPoll(postId) {
  return data(await supabase.rpc('post_poll_state', { target_post: postId }));
}
export async function voteOnPoll(postId, option) {
  return data(await supabase.rpc('vote_on_post_poll', { target_post: postId, selected_option: option }));
}
export async function getRoomMemberships() {
  const rows = await data(await supabase.from('room_memberships').select('room_id'));
  return rows.map(row => row.room_id);
}
async function setPersonalItem(table, column, id, enabled) {
  if (!enabled) return data(await supabase.from(table).delete().eq(column, id));
  const result = await supabase.from(table).insert({ [column]: id });
  if (result.error?.code !== '23505') return data(result);
}
export const setRoomMembership = (roomId, joined) => setPersonalItem('room_memberships', 'room_id', roomId, joined);
export const setPostBookmark = (postId, saved) => setPersonalItem('post_bookmarks', 'post_id', postId, saved);
export async function getReplies(postId, parentId, newestFirst, page) {
  return data(await supabase.rpc('post_thread_with_badges', {
    target_post: postId, parent_comment: parentId, newest_first: newestFirst, page_number: page,
  }));
}
export async function saveReply({ postId, parentId, body, images, requestId, replyId, expectedEdit }) {
  return data(await supabase.rpc('save_reply', {
    target_post: postId, parent_comment: parentId ?? null, body, image_ids: images,
    request_id: requestId ?? null, target_reply: replyId ?? null, expected_edit: expectedEdit ?? null,
  }));
}
export async function getMessages(roomId) {
  const messages = await data(await supabase.from('messages').select(`id,author_id,body,created_at,${authors}`).eq('room_id', roomId).order('created_at', { ascending: false }).limit(100));
  return messages.reverse();
}
export async function addEntry(table, fields) {
  return data(await supabase.from(table).insert(fields));
}
export async function deleteEntry(table, id) {
  return data(await supabase.from(table).delete().eq('id', id));
}
export async function setReaction(post, userId) {
  if (post.liked) return data(await supabase.from('reactions').delete().eq('post_id', post.id).eq('author_id', userId));
  const result = await supabase.from('reactions').insert({ post_id: post.id });
  if (result.error?.code !== '23505') return data(result);
}
export async function reportEntry(kind, id, reason) {
  const result = await supabase.from('reports').insert({ target_kind: kind, target_id: id, reason });
  if (result.error?.code !== '23505') return data(result);
}

export async function getAdminStatus() { return data(await supabase.rpc('is_community_admin')); }
export async function findMembers(search) { return data(await supabase.rpc('find_community_members', { search_text: search })); }
export async function getAdminMembers(search = '', page = 0) { return data(await supabase.rpc('list_community_members', { search_text: search, page_number: page })); }
export async function setAmbassador(userId, school) { return data(await supabase.rpc('set_school_ambassador', { member_id: userId, school_name: school })); }
export async function getAmbassadors(search = '', page = 0) {
  let query = supabase.from('ambassadors').select('user_id,school,profile:profiles(name,avatar_path,country)').order('school').order('user_id');
  if (search.trim()) query = query.ilike('school', '%' + search.trim().replace(/[\\%_]/g, '\\$&') + '%');
  return data(await query.range(page * 40, page * 40 + 39));
}

export async function getRegistrationStatus() {
  return data(await supabase.rpc('registration_status'));
}

export async function searchInstitutions(country, search) {
  return data(await supabase.rpc('search_institutions', { country, search_text: search }));
}

export async function saveRegistration(id, profile, { countryCode, selected, submitted, shareCampus }, inviteCode = null) {
  await data(await supabase.rpc(inviteCode ? 'registration_save_invited' : 'registration_save', {
    ...(inviteCode ? { invite_code: inviteCode } : {}),
    display_name: profile.name,
    next_username: profile.username,
    country_code: countryCode,
    institution_id: selected?.id ?? null,
    institution_name: submitted?.name ?? null,
    institution_kind: submitted?.kind ?? null,
    institution_city: submitted?.city ?? null,
    institution_campus: submitted?.campus ?? null,
    share_campus: shareCampus,
  }));
  return Promise.all([getProfile(id), getRegistrationStatus()]);
}


export async function saveOptionalRegistration(id, profile) {
  await data(await supabase.rpc('registration_save_optional', {
    display_name: profile.name,
    next_username: profile.username,
    country_label: profile.country,
    school_name: profile.school,
  }));
  return Promise.all([getProfile(id), getRegistrationStatus()]);
}
