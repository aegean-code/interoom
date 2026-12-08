import { roomById } from './rooms.js';

export const roomHosts = {
  general: 'general',
  'study-lounge': 'study',
  'university-careers': 'careers',
  'life-abroad': 'abroad',
  'culture-exchange': 'culture',
};
export const rootDomain = 'interoom.org';
const standaloneViews = ['ambassadors', 'admin', 'members', 'verification', 'globe', 'campus', 'welcome', 'study-groups', 'guidelines', 'reporting', 'privacy-controls', 'settings'];
export const settingsSections = ['appearance', 'notifications', 'privacy', 'account', 'accessibility'];
const countryViews = ['members', 'globe'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function studyGroupIdFromRoom(roomId) {
  const id = roomId?.startsWith('campus-study-') ? roomId.slice('campus-study-'.length) : '';
  return uuid.test(id) ? id.toLowerCase() : null;
}

export function campusIdFromRoom(roomId) {
  const id = roomId?.startsWith('campus-') ? roomId.slice(7) : '';
  return uuid.test(id) ? id.toLowerCase() : null;
}

function placeParams(country, city, school) {
  if (!/^[a-zA-Z]{2}$/.test(country || '')) return {};
  const countryCode = country.toUpperCase();
  if (!/^[1-9]\d{0,9}$/.test(city || '') || Number(city) > 2_147_483_647) return { countryCode };
  const cityId = Number(city);
  const schoolName = school?.trim();
  return { countryCode, cityId, ...(schoolName && [...schoolName].length <= 120 ? { schoolName } : {}) };
}

export function isInteroomHost(host) {
  return host === rootDomain || host === `www.${rootDomain}` ||
    Object.values(roomHosts).some(prefix => host === `${prefix}.${rootDomain}`);
}
export function currentRoute(location) {
  const room = Object.entries(roomHosts).find(([, host]) => location.hostname === `${host}.${rootDomain}`)?.[0];
  const query = new URLSearchParams(location.search);
  const requestedRoom = query.get('room');
  if (query.get('view') === 'messages') return { roomId: null, view: 'messages', conversationId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.get('conversation') || '') ? query.get('conversation') : null };
  const view = query.get('view');
  const postId = query.get('post');
  const sort = query.get('sort');
  if (standaloneViews.includes(view)) {
    const institutionId = query.get('institution');
    const groupId = query.get('group');
    return {
      roomId: null, view,
      ...(view === 'settings' ? { settingsSection: settingsSections.includes(query.get('section')) ? query.get('section') : 'appearance' } : {}),
      ...(countryViews.includes(view) ? placeParams(query.get('country'), query.get('city'), query.get('school')) : {}),
      ...(view === 'members' && query.get('edit') === 'profile' ? { editProfile: true } : {}),
      ...(view === 'members' && query.get('edit') === 'details' ? { editDetails: true } : {}),
      ...(view === 'members' && query.get('show') === 'recommended' ? { showRecommendations: true } : {}),
      ...(view === 'study-groups' && uuid.test(groupId ?? '') ? { groupId: groupId.toLowerCase(), ...(uuid.test(postId ?? '') ? { postId } : {}) } : {}),
      ...(view === 'campus' && uuid.test(institutionId ?? '') ? { institutionId: institutionId.toLowerCase(), ...(uuid.test(postId ?? '') ? { postId } : {}) } : {}),
    };
  }
  return {
    roomId: room || (Object.hasOwn(roomById, requestedRoom) ? requestedRoom : null),
    view: query.get('view') === 'chat' || (room && !query.has('view')) ? 'chat' : 'posts',
    ...(!postId && ['popular', 'trending'].includes(sort) ? { sort } : {}),
    ...(uuid.test(postId ?? '') ? { postId } : {}),
  };
}
export function roomUrl(roomId, view, location, subdomainsEnabled, conversationId = null, postId = null, countryCode = null, { cityId, schoolName, editProfile, institutionId, editDetails, showRecommendations, groupId, sort, settingsSection } = {}) {
  const params = new URLSearchParams();
  if (view === 'chat' || view === 'messages' || standaloneViews.includes(view)) params.set('view', view);
  if (view === 'settings' && settingsSections.includes(settingsSection)) params.set('section', settingsSection);
  if (countryViews.includes(view)) {
    const place = placeParams(countryCode, cityId, schoolName);
    if (place.countryCode) params.set('country', place.countryCode);
    if (place.cityId) params.set('city', place.cityId);
    if (place.schoolName) params.set('school', place.schoolName);
  }
  if (view === 'members' && (editDetails || editProfile)) params.set('edit', editDetails ? 'details' : 'profile');
  if (view === 'members' && showRecommendations) params.set('show', 'recommended');
  if (view === 'study-groups' && uuid.test(groupId ?? '')) {
    params.set('group', groupId.toLowerCase());
    if (uuid.test(postId ?? '')) params.set('post', postId);
  }
  if (view === 'campus' && uuid.test(institutionId ?? '')) {
    params.set('institution', institutionId.toLowerCase());
    if (uuid.test(postId ?? '')) params.set('post', postId);
  }
  if (view === 'messages' && conversationId) params.set('conversation', conversationId);
  if (view === 'posts' && ['popular', 'trending'].includes(sort)) params.set('sort', sort);
  if (view === 'posts' && postId) { params.set('view', 'posts'); params.set('post', postId); }
  const production = isInteroomHost(location.hostname) && subdomainsEnabled;
  if (!production && roomId) params.set('room', roomId);
  const origin = production && view !== 'settings'
    ? `https://${roomId ? roomHosts[roomId] : 'www'}.${rootDomain}`
    : location.origin;
  if (production && roomId && view === 'posts') params.set('view', 'posts');
  return `${origin}/${params.size ? '?' + params : ''}`;
}
