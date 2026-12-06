import { isInteroomHost } from './routing.js';

const storageKey = 'interoom.registration.invitation';
const lifetime = 30 * 24 * 60 * 60 * 1000;

export function invitationCode(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase() : null;
}

export function readInvitation(search, storage, now = Date.now()) {
  const code = invitationCode(new URLSearchParams(search).get('invite'));
  if (code) {
    try { storage?.setItem(storageKey, JSON.stringify({ code, expires: now + lifetime })); } catch { /* Storage is optional. */ }
    return code;
  }
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) ?? 'null');
    return saved?.expires > now ? invitationCode(saved.code) : null;
  } catch { return null; }
}

export function clearInvitation(storage) {
  try { storage?.removeItem(storageKey); } catch { /* Storage is optional. */ }
}

export function invitationLink(code, location) {
  const url = new URL('/', isInteroomHost(location.hostname) ? 'https://www.interoom.org' : location.origin);
  url.searchParams.set('invite', code);
  return url.href;
}
