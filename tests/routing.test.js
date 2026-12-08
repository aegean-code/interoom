import test from 'node:test';
import assert from 'node:assert/strict';
import { currentRoute, isInteroomHost, roomUrl } from '../src/routing.js';

test('each room resolves from its subdomain', () => {
  for (const [host,id] of [['general','general'],['study','study-lounge'],['careers','university-careers'],['abroad','life-abroad'],['culture','culture-exchange']]) {
    assert.deepEqual(currentRoute(new URL(`https://${host}.interoom.org/`)), {roomId:id,view:'chat'});
  }
});
test('preview links keep a single origin and preserve rooms across reloads', () => {
 const location=new URL('https://preview.vercel.app/');
 const url=roomUrl('study-lounge','chat',location,true);
 assert.equal(new URL(url).origin,location.origin);
 assert.deepEqual(currentRoute(new URL(url)),{roomId:'study-lounge',view:'chat'});
});
test('production subdomains are enabled only after provisioning', () => {
 const location=new URL('https://www.interoom.org/');
 assert.equal(roomUrl('study-lounge','chat',location,true),'https://study.interoom.org/?view=chat');
 assert.equal(roomUrl('study-lounge','posts',location,true),'https://study.interoom.org/?view=posts');
 assert.equal(new URL(roomUrl('study-lounge','chat',location,false)).hostname,location.hostname);
 assert.equal(isInteroomHost('interoom.org.evil.example'),false);
 assert.equal(isInteroomHost('untrusted.interoom.org'),false);
 assert.equal(currentRoute(new URL('https://preview.vercel.app/?room=__proto__')).roomId,null);
});

test('ambassador and admin pages survive reload and navigation from a room', () => {
 for (const view of ['ambassadors','admin','members','verification']) {
  assert.deepEqual(currentRoute(new URL(`https://general.interoom.org/?view=${view}`)), {roomId:null,view});
  const url=roomUrl(null,view,new URL('https://www.interoom.org/'),false);
  assert.deepEqual(currentRoute(new URL(url)),{roomId:null,view});
 }
});

test('globe country selections and filtered Members links survive reload', () => {
 const location = new URL('https://culture.interoom.org/');
 for (const view of ['globe', 'members']) {
  const url = roomUrl(null, view, location, true, null, null, 'KG');
  assert.equal(url, `https://www.interoom.org/?view=${view}&country=KG`);
  assert.deepEqual(currentRoute(new URL(url)), { roomId: null, view, countryCode: 'KG' });
 }
 assert.equal(currentRoute(new URL('https://www.interoom.org/?view=globe&country=kg')).countryCode, 'KG');
 assert.equal(currentRoute(new URL('https://www.interoom.org/?view=members&country=%C3%9F')).countryCode, undefined);
 assert.equal(currentRoute(new URL('https://www.interoom.org/?view=verification&country=KG')).countryCode, undefined);
});

test('city and school links keep their place and validate parent parameters', () => {
  const location = new URL('https://www.interoom.org/');
  const schoolName = 'Bishkek Language & Arts School';
  for (const view of ['globe', 'members']) {
    const url = roomUrl(null, view, location, true, null, null, 'KG', { cityId: 101, schoolName });
    assert.deepEqual(currentRoute(new URL(url)), { roomId: null, view, countryCode: 'KG', cityId: 101, schoolName });
  }
  assert.deepEqual(currentRoute(new URL('?view=globe&city=101&school=School', location)), { roomId: null, view: 'globe' });
  assert.deepEqual(currentRoute(new URL('?view=members&country=KG&city=2147483648&school=School', location)), { roomId: null, view: 'members', countryCode: 'KG' });
  assert.deepEqual(currentRoute(new URL(roomUrl(null, 'members', location, true, null, null, null, { editProfile: true }))), { roomId: null, view: 'members', editProfile: true });
});

test('campus community links survive reload without allowing arbitrary room identifiers', () => {
 const institutionId = '70000000-0000-4000-8000-000000000123';
 const location = new URL('https://study.interoom.org/');
 const url = roomUrl(null, 'campus', location, true, null, null, null, { institutionId });
 assert.equal(url, `https://www.interoom.org/?view=campus&institution=${institutionId}`);
 assert.deepEqual(currentRoute(new URL(url)), { roomId: null, view: 'campus', institutionId });
 assert.deepEqual(currentRoute(new URL('?view=campus&institution=general', location)), { roomId: null, view: 'campus' });
 assert.deepEqual(currentRoute(new URL(`?room=campus-${institutionId}`, 'https://www.interoom.org/')), { roomId: null, view: 'posts' });
});

test('getting-started links keep their destination after reload', () => {
 const location = new URL('https://www.interoom.org/');
 assert.deepEqual(currentRoute(new URL(roomUrl(null, 'welcome', location, false))), { roomId: null, view: 'welcome' });
 assert.deepEqual(currentRoute(new URL(roomUrl(null, 'members', location, false, null, null, null, { editDetails: true }))),
   { roomId: null, view: 'members', editDetails: true });
 assert.deepEqual(currentRoute(new URL(roomUrl(null, 'members', location, false, null, null, null, { showRecommendations: true }))),
   { roomId: null, view: 'members', showRecommendations: true });
});

test('private Campus post links retain the Campus rather than resolving as public post links', () => {
  const institutionId = '70000000-0000-4000-8000-000000000123';
  const postId = '70000000-0000-4000-8000-000000000124';
  const location = new URL('https://study.interoom.org/');
  const url = roomUrl(null, 'campus', location, true, null, postId, null, { institutionId });
  assert.deepEqual(currentRoute(new URL(url)), { roomId: null, view: 'campus', institutionId, postId });
});

test('study group discussion links keep the group scope on the main domain', () => {
  const group = '00000000-0000-4000-8000-000000000022';
  const post = '00000000-0000-4000-8000-000000000033';
  const url = new URL(roomUrl(null, 'study-groups', new URL('https://study.interoom.org'), true, null, post, null, { groupId: group }));
  assert.equal(url.host, 'www.interoom.org');
  assert.deepEqual(currentRoute(url), { roomId: null, view: 'study-groups', groupId: group, postId: post });
  assert.deepEqual(currentRoute(new URL('https://interoom.org/?view=study-groups&group=bad&post=' + post)), { roomId: null, view: 'study-groups' });
});

test('the welcome link opens the popular discussion feed and survives reload', () => {
  const local = new URL('http://localhost:3000');
  const url = new URL(roomUrl(null, 'posts', local, false, null, null, null, { sort: 'popular' }));
  assert.deepEqual(currentRoute(url), { roomId: null, view: 'posts', sort: 'popular' });
  assert.deepEqual(currentRoute(new URL('/?sort=unknown', local)), { roomId: null, view: 'posts' });
});

test('settings sections are reloadable on both the main and room origins', () => {
  const location = new URL('https://study.interoom.org/?view=chat');
  const url = roomUrl(null, 'settings', location, true, null, null, null, { settingsSection: 'privacy' });
  assert.equal(url, 'https://study.interoom.org/?view=settings&section=privacy');
  assert.deepEqual(currentRoute(new URL(url)), { roomId: null, view: 'settings', settingsSection: 'privacy' });
  assert.deepEqual(currentRoute(new URL('/?view=settings&section=unknown', location)), { roomId: null, view: 'settings', settingsSection: 'appearance' });
});
