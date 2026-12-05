import { supabase } from './community';

async function rpc(name, args) {
  if (!supabase) throw new Error('Connection unavailable');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

export const campusApi = {
  institutions: (search = '', page = 0) => rpc('institution_directory', { search_text: search, page_number: page }),
  directory: (institutionId = null, search = '', page = 0) => rpc('campus_directory', {
    p_institution: institutionId, search_text: search, page_number: page,
  }),
  enable: (institutionId, description) => rpc('campus_enable', {
    p_institution: institutionId, p_description: description,
  }),
  requestAccess: room => rpc('campus_request_access', { p_room: room }),
  members: (room, page) => rpc('campus_members', { p_room: room, page_number: page }),
  applications: (room, page) => rpc('campus_applications', { p_room: room, page_number: page }),
  reviewAccess: (room, item, action) => rpc('campus_review_access', {
    p_room: room, p_user: item.user_id, p_version: item.version, p_action: action,
  }),
  reports: (room, page) => rpc('campus_reports', { p_room: room, page_number: page }),
  pin: (room, post) => rpc('campus_pin_post', { p_room: room, p_post: post.id, pinned: !post.campus_pinned_at }),
};
