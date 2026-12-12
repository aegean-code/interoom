import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';
import { createMembersApi, memberError } from '../src/members-api.js';
import { notificationLabel } from '../src/notifications-api.js';

const db = new PGlite();
const id = n => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function asUser(n, sql, args = []) {
  await db.exec('begin;set local role authenticated');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [n ? id(n) : '']);
    const { rows } = await db.query(sql, args); await db.exec('commit'); return rows;
  } catch (e) { await db.exec('rollback'); throw e; }
}
const rpc = async (n, sql, args) => (await asUser(n, sql, args))[0]?.value;
const directory = (n, search = '', section = 'discover', page = 0) => rpc(n, 'select public.social_directory($1,$2,$3) as value', [search, section, page]);
const globeCountries = n => rpc(n, 'select public.social_globe_countries() as value');
const countryDirectory = (n, code, search = '', page = 0) => rpc(n, 'select public.social_country_directory($1,$2,$3) as value', [code, search, page]);
const globeProfile = n => rpc(n, 'select public.social_globe_profile() as value');
const citySearch = (n, search) => rpc(n, 'select public.social_globe_city_search($1) as value', [search]);
const globeSave = (n, city, school = false, expectedSchool = null) => rpc(n, 'select public.social_globe_save_profile($1,$2,$3) as value', [city, school, expectedSchool]);
const globePlaces = (n, code) => rpc(n, 'select public.social_globe_places($1) as value', [code]);
const globeDirectory = (n, code, city, school = null, search = '', page = 0) => rpc(n, 'select public.social_globe_directory($1,$2,$3,$4,$5) as value', [code, city, school, search, page]);
const action = (n, peer, value) => rpc(n, 'select public.social_friend_action($1,$2) as value', [id(peer), value]);
const save = (n, bio = '', interests = '', languages = '', discoverable = true, requests = true) => rpc(n, 'select public.social_save_profile($1,$2,$3,$4,$5) as value', [bio, interests, languages, discoverable, requests]);
const inbox = n => rpc(n, 'select public.notice_inbox() as value');
const block = (n, peer, value) => rpc(n, 'select public.dm_set_block($1,$2) as value', [id(peer), value]);
const denies = fn => assert.rejects(fn, e => e.code === '42501');
const invalid = fn => assert.rejects(fn, e => e.code === '22023');
const istanbul = 1159151579;
const ankara = 1159151255;
const bishkek = 1159150813;

before(async () => {
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to anon,authenticated;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now()-interval '1 day',deleted_at timestamptz,is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;create publication supabase_realtime;`);
  await db.exec(storageFixture);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(file => file.endsWith('.sql')).sort();
  const registration = files.findIndex(file => file.includes('required_registration'));
  for (const file of files.slice(0, registration)) await db.exec(await readFile(new URL(file, dir), 'utf8'));
  for (let n = 1; n <= 100; n++) {
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3<>99 then now() end)', [id(n), `friend${n}@example.invalid`, n]);
    if (n !== 100) await db.query('insert into public.profiles(id,name,username,country,school) values($1,$2,$3,$4,$5)', [id(n), `Local member ${String(n).padStart(3, '0')}`, `friend_${n}`, 'Türkiye', 'Local School']);
  }
  await db.query('update auth.users set is_anonymous=true where id=$1', [id(79)]);
  await db.query('update auth.users set deleted_at=now() where id=$1', [id(80)]);
  for (const file of files.slice(registration)) await db.exec(await readFile(new URL(file, dir), 'utf8'));
});
after(() => db.close());

test('requests are idempotent, recipient-approved, private, and notify both sides at the right time', async () => {
  assert.equal(await action(1, 2, 'request'), 'pending');
  assert.equal(await action(1, 2, 'request'), 'pending');
  assert.equal(await action(2, 1, 'request'), 'pending', 'crossed requests cannot auto-accept');
  assert.equal((await inbox(2)).items.length, 1);
  assert.equal((await inbox(1)).items.length, 0);
  await denies(() => action(1, 2, 'accept'));
  await denies(() => action(1, 2, 'decline'));
  await denies(() => action(2, 1, 'cancel'));
  await denies(() => action(3, 1, 'accept'));
  assert.deepEqual(await asUser(3, 'select * from public.friendships'), []);
  assert.equal((await directory(2, '', 'requests')).incoming_count, 1);
  assert.equal(await action(2, 1, 'accept'), 'accepted');
  assert.equal(await action(2, 1, 'accept'), 'accepted');
  assert.equal((await directory(1, '', 'friends')).items[0].id, id(2));
  assert.equal((await directory(2, '', 'friends')).friends_count, 1);
  assert.equal((await inbox(1)).items[0].kind, 'friend_accepted');
  assert.equal((await inbox(1)).items.length, 1);
  assert.equal((await inbox(2)).unread_count, 0);
  assert.equal((await inbox(2)).items[0].unavailable, true);
  await assert.rejects(() => action(1, 2, 'cancel'), e => e.code === '22023');
  assert.equal(await action(1, 2, 'remove'), 'removed');
  assert.equal((await directory(2, '', 'friends')).friends_count, 0);
  assert.equal((await inbox(1)).unread_count, 0);
});

test('cancel/decline archive notices and enforce a seven-day retry cooldown', async () => {
  await action(4, 5, 'request'); await action(4, 5, 'cancel');
  assert.equal((await inbox(5)).unread_count, 0);
  await assert.rejects(() => action(4, 5, 'request'), e => e.code === 'P0001');
  await db.query("update public.friendships set updated_at=now()-interval '8 days' where user_low=$1", [id(4)]);
  await action(4, 5, 'request');
  assert.equal((await inbox(5)).unread_count, 1, 'new request gets a new notification version');
  await action(5, 4, 'decline');
  await assert.rejects(() => action(5, 4, 'accept'), e => e.code === '22023');
  assert.equal((await directory(4, '', 'requests')).items.length, 0);
  await assert.rejects(() => action(5, 4, 'request'), e => e.code === 'P0001');
});

test('discovery and request privacy preserve existing relationships without leaking emails', async () => {
  await save(6, ' A small bio ', 'Robotics, chess', 'Turkish, English', false);
  assert.equal((await directory(7, '@friend_6')).items.some(p => p.id === id(6)), false);
  await denies(() => action(7, 6, 'request'));
  await save(6, 'A small bio', 'Robotics, chess', 'Turkish, English', true, false);
  const person = (await directory(7, '@friend_6')).items[0];
  assert.equal(person.bio, 'A small bio'); assert.equal(person.allow_requests, false);
  assert.equal(JSON.stringify(person).includes('@example.invalid'), false);
  await denies(() => action(7, 6, 'request'));
  await save(6); await action(7, 6, 'request');
  await save(6, '', '', '', false, false);
  assert.equal((await directory(7, '', 'requests')).items[0].id, id(6));
  await action(6, 7, 'accept');
  assert.equal((await directory(7, '', 'friends')).items[0].id, id(6));
  assert.deepEqual(await asUser(7, 'select * from public.member_details where user_id=$1', [id(6)]), []);
});

test('blocks prevent discovery and requests in both directions; unblocking cannot restore friendship', async () => {
  await action(8, 9, 'request'); await action(9, 8, 'accept');
  await block(8, 9, true);
  for (const [a, b] of [[8, 9], [9, 8]]) {
    assert.equal((await directory(a, `@friend_${b}`)).items.some(p => p.id === id(b)), false);
    assert.equal((await directory(a, '', 'friends')).items.length, 0);
    await denies(() => action(a, b, 'request'));
    assert.deepEqual(await asUser(a, 'select * from public.friendships'), []);
  }
  await block(8, 9, false);
  assert.equal((await directory(8, '', 'friends')).items.length, 0);
  assert.equal((await inbox(8)).unread_count, 0);
  await action(10, 11, 'request'); await block(11, 10, true); await block(11, 10, false);
  assert.equal((await directory(10, '', 'requests')).items.length, 0);
});

test('verified profiles are mandatory and clients cannot forge friendship/profile state or call internal helpers', async () => {
  for (const n of [null, 99, 100]) {
    await denies(() => directory(n)); await denies(() => save(n)); await denies(() => action(n, 12, 'request'));
  }
  for (const n of [99, 100]) await denies(() => action(12, n, 'request'));
  for (const sql of [
    "update public.friendships set status='accepted'",
    'delete from public.friendships',
    "insert into public.friendships(user_low,user_high,requester_id) values($1,$2,$1)",
    "insert into public.member_details(user_id,bio) values($1,'forged')",
    "update public.member_details set bio='forged'",
    'select * from interoom_private.friend_request_events',
    'select interoom_private.social_archive_notices($1)',
  ]) await denies(() => asUser(12, sql, sql.includes('$2') ? [id(12), id(13)] : sql.includes('$1') ? [id(12)] : []));
  await db.exec('begin;set local role anon');
  await assert.rejects(() => db.query('select public.social_directory()'), e => e.code === '42501');
  await db.exec('rollback');
});

test('request limits cannot be bypassed by cancelling; daily cap also applies', async () => {
  for (let n = 21; n <= 30; n++) { await action(20, n, 'request'); await action(20, n, 'cancel'); }
  await assert.rejects(() => action(20, 31, 'request'), e => e.code === 'P0001');
  await db.query("insert into interoom_private.friend_request_events(actor_id,created_at) select $1,now()-interval '2 hours' from generate_series(1,50)", [id(32)]);
  await assert.rejects(() => action(32, 33, 'request'), e => e.code === 'P0001');
});

test('profile edits derive ownership and validate fields; directory search is literal and paginated', async () => {
  await save(14, ' Bio ', 'UniqueRobotics', 'Türkçe');
  assert.equal((await directory(14)).own.bio, 'Bio');
  assert.equal((await directory(15, 'uniquerobotics')).items[0].id, id(14));
  assert.equal((await directory(15, '%')).items.length, 0);
  for (const call of [() => save(14, 'x'.repeat(281)), () => save(14, '', 'x'.repeat(161)), () => save(14, '', '', 'x'.repeat(121)), () => save(14, null), () => directory(14, '', 'invalid'), () => directory(14, '', 'discover', -1), () => action(14, 14, 'request')]) await assert.rejects(call, e => e.code === '22023');
  const first = await directory(15), second = await directory(15, '', 'discover', 1);
  assert.equal(first.items.length, 24); assert.equal(second.items.length, 24);
  assert.equal(new Set([...first.items, ...second.items].map(x => x.id)).size, 48);
  assert.deepEqual((await directory(15)).items, first.items);
  assert.equal((await directory(15, '@friend_99')).total, 0);
});

test('message availability respects new-conversation privacy while keeping existing threads open', async () => {
  await rpc(16, 'select public.dm_start_conversation($1) as value', [id(17)]);
  await db.query('insert into public.dm_preferences(user_id,allow_new_conversations) values($1,false)', [id(17)]);
  assert.equal((await directory(16, '@friend_17')).items[0].can_message, true);
  assert.equal((await directory(18, '@friend_17')).items[0].can_message, false);
});

test('globe counts and country results share member discovery permissions and normalize saved country aliases', async () => {
  const countries = [
    [71, 'Canada'], [72, '  UNITED\tSTATES  '], [73, 'USA'], [74, 'U.S.'],
    [75, 'United States, Illinois'], [76, 'US'], [77, 'US'], [78, 'US'],
    [79, 'US'], [80, 'US'], [81, ''], [82, 'CÔTE DʼIVOIRE'], [83, 'Ivory Coast'],
    [84, 'TÜRKİYE'], [85, 'Turkey'], [86, 'United Kingdom'], [87, 'UK'],
    [88, 'South Korea'], [89, 'KOR'], [90, 'Kyrgyz Republic'], [91, 'Kyrgyzstan'],
    [99, 'US'],
  ];
  for (const [n, country] of countries) {
    await db.query('update public.profiles set country=$1 where id=$2', [country, id(n)]);
  }
  await action(71, 76, 'request');
  await action(76, 71, 'accept');
  await save(76, '', '', '', false);
  await block(71, 77, true);
  await block(78, 71, true);

  const counts = await globeCountries(71);
  const byCode = new Map(counts.map(entry => [entry.code, entry]));
  assert.deepEqual(byCode.get('US'), { code: 'US', label: 'United States', count: 3 });
  for (const code of ['CI', 'GB', 'KG', 'KR']) {
    assert.equal(byCode.get(code)?.count ?? 0, 0);
  }
  assert.equal(byCode.has('CA'), false);
  assert.equal(counts.every(entry => Object.keys(entry).length === 3), true);

  const unitedStates = await countryDirectory(71, 'US');
  assert.deepEqual(unitedStates.items.map(item => item.id), [id(72), id(73), id(74)]);
  assert.equal(unitedStates.items[0].country, countries[1][1]);
  assert.equal(unitedStates.total, byCode.get('US').count);
  assert.equal(unitedStates.friends_count, 1);
  assert.equal((await countryDirectory(71, 'US', '@friend_73')).items[0].id, id(73));
  assert.equal((await directory(71, '', 'friends')).items[0].id, id(76));
  assert.equal((await countryDirectory(71, 'CA')).total, 0);

  const turkey = await countryDirectory(71, 'TR');
  const turkeyNext = await countryDirectory(71, 'TR', '', 1);
  assert.equal(turkey.total, byCode.get('TR').count);
  assert.equal(new Set([...turkey.items, ...turkeyNext.items].map(item => item.id)).size, 48);
  assert.equal((await countryDirectory(71, 'TR', '@friend_84')).items[0].id, id(84));
  assert.equal((await countryDirectory(71, 'TR', '@friend_85')).items[0].id, id(85));

  await asUser(72, 'update public.profiles set country=$1 where id=$2', ['Canada', id(72)]);
  assert.equal((await countryDirectory(71, 'US')).total, 2);
  assert.equal((await globeCountries(71)).find(entry => entry.code === 'CA'), undefined);
  assert.equal((await countryDirectory(71, 'CA')).total, 1);
});

test('student globe RPCs require an eligible member and keep their lookup and peer data private', async () => {
  for (const n of [null, 79, 80, 99, 100]) {
    await denies(() => globeCountries(n));
    await denies(() => countryDirectory(n, 'TR'));
  }
  for (const code of [null, '', 'United States', 'US%']) {
    await assert.rejects(() => countryDirectory(71, code), e => e.code === '22023');
  }
  await deniedGlobeAnon('select public.social_globe_countries()');
  await deniedGlobeAnon("select public.social_country_directory('TR')");
  for (const sql of [
    'select * from interoom_private.social_globe_country_aliases',
    'select * from interoom_private.social_member_peers(auth.uid())',
    "select interoom_private.social_directory_result(auth.uid(), '', 'discover', 0, 'TR')",
  ]) await denies(() => asUser(71, sql));

  async function deniedGlobeAnon(sql) {
    await db.exec('begin;set local role anon');
    try { await denies(() => db.query(sql)); }
    finally { await db.exec('rollback'); }
  }
});

test('globe placement starts private, limits selection to the saved country, and resets after relevant profile changes', async () => {
  const actor = 41;
  assert.deepEqual(await globeProfile(actor), {
    country: { code: 'TR', label: 'Türkiye' }, city: null, school: 'Local School', share_school: false,
  });
  const [match] = await citySearch(actor, '  iSTANBUL ');
  assert.equal(match.id, istanbul);
  assert.deepEqual(Object.keys(match).sort(), ['id', 'label', 'region']);
  assert.deepEqual(await citySearch(actor, 'Bishkek'), []);
  await invalid(() => citySearch(actor, 'x'.repeat(81)));
  await invalid(() => globeSave(actor, bishkek));
  await invalid(() => globeSave(actor, null, true));
  await invalid(() => globeSave(actor, istanbul, null));

  await assert.rejects(() => globeSave(actor, istanbul, true), e => e.code === '40001');
  assert.equal((await globeSave(actor, istanbul, true, 'Local School')).share_school, true);
  await asUser(actor, "update public.profiles set country='Turkey' where id=auth.uid()");
  assert.equal((await globeProfile(actor)).share_school, true);
  assert.equal((await globeProfile(actor)).city.id, istanbul);

  await asUser(actor, "update public.profiles set school='Another School' where id=auth.uid()");
  await assert.rejects(() => globeSave(actor, ankara, true, 'Local School'), e => e.code === '40001');
  assert.equal((await globeProfile(actor)).share_school, false);
  assert.equal((await globeProfile(actor)).city.id, istanbul);
  assert.equal((await globeSave(actor, istanbul, true, 'Another School')).school, 'Another School');
  await asUser(actor, "update public.profiles set school='' where id=auth.uid()");
  await invalid(() => globeSave(actor, istanbul, true));

  await asUser(actor, "update public.profiles set country='Kyrgyz Republic' where id=auth.uid()");
  assert.equal((await globeProfile(actor)).city, null);
  assert.equal((await citySearch(actor, 'Bishkek'))[0].id, bishkek);
  assert.equal((await globeSave(actor, bishkek)).city.id, bishkek);
  await asUser(actor, "update public.profiles set country='Turkey' where id=auth.uid()");
  await asUser(actor, "update public.profiles set country='Kyrgyzstan' where id=auth.uid()");
  assert.equal((await globeProfile(actor)).city, null);
  await globeSave(actor, bishkek);
  assert.equal((await globeSave(actor, null)).city, null);
  await asUser(actor, "update public.profiles set country='Unmapped place' where id=auth.uid()");
  assert.equal((await globeProfile(actor)).country, null);
  assert.deepEqual(await citySearch(actor, ''), []);
});

test('country drill-down groups only discoverable shared cities and explicitly shared schools', async () => {
  const schools = [
    [43, 'Globe Academy'], [44, 'gLOBE  aCADEMY'], [45, 'Hidden Academy'], [46, 'Legacy School'],
    [47, 'Blocked Academy'], [48, 'Blocked Academy'], [49, 'Undiscoverable Academy'], [51, 'Globe Academy Annex'], [52, 'Globe Academy'],
  ];
  for (const [n, school] of schools) {
    await asUser(n, 'update public.profiles set school=$1 where id=auth.uid()', [school]);
  }
  await db.query('insert into public.student_verifications(user_id,school) values($1,$2),($3,$4)', [
    id(43), 'Globe Academy', id(45), 'Hidden Academy',
  ]);
  const savedSchools = new Map(schools);
  for (const n of [42, 43, 44, 47, 48, 49, 51, 52]) await globeSave(n, istanbul, true, savedSchools.get(n) ?? 'Local School');
  await globeSave(45, istanbul);
  await globeSave(50, ankara);
  await block(42, 47, true);
  await block(48, 42, true);
  await save(49, '', '', '', false);

  const places = await globePlaces(42, 'TR');
  assert.deepEqual(places.map(({ id, count }) => [id, count]), [[istanbul, 5]]);
  assert.ok(Math.abs(places[0].coordinates[0] - 29) < 0.2);
  assert.ok(Math.abs(places[0].coordinates[1] - 41) < 0.2);
  assert.deepEqual(places[0].schools, [{ count: 3, label: 'Globe Academy' }]);
  const campusCities = await globePlaces(42, 'KG');
  assert.ok(campusCities.length > 0 && campusCities.every(city => city.count === 0 && city.schools.length === 0));

  const directoryByCountry = await countryDirectory(42, 'TR');
  assert.deepEqual(await globeDirectory(42, 'TR', istanbul), directoryByCountry);
  assert.deepEqual(await globeDirectory(42, 'TR', istanbul, 'gLoBe academy'), directoryByCountry);
  assert.equal((await globeDirectory(42, 'TR', istanbul, null, 'Hidden Academy')).total, 0);
  assert.equal((await directory(42, 'Hidden Academy')).total, 0);
  assert.equal((await countryDirectory(42, 'TR', '@friend_43')).items[0].verified_school, 'verified');
  assert.ok(directoryByCountry.items.every(item => item.school === ''));
  assert.equal((await globeDirectory(42, 'TR', istanbul, 'Globe Academy', '@friend_44')).total, 1);

  await asUser(43, "update public.profiles set school='New School' where id=auth.uid()");
  assert.equal((await globePlaces(42, 'TR'))[0].count, 5);
  assert.deepEqual((await globePlaces(42, 'TR'))[0].schools, []);
  assert.deepEqual(await globeDirectory(42, 'TR', istanbul, 'New School'), await countryDirectory(42, 'TR'));
});

test('city and school RPCs require eligible profiles and deny direct table access', async () => {
  for (const n of [null, 79, 80, 99, 100]) {
    await denies(() => globeProfile(n));
    await denies(() => citySearch(n, ''));
    await denies(() => globeSave(n, istanbul));
    await denies(() => globePlaces(n, 'TR'));
    await denies(() => globeDirectory(n, 'TR', istanbul));
  }
  for (const sql of [
    'select * from interoom_private.social_globe_cities',
    'select * from interoom_private.social_globe_selections',
    'select * from interoom_private.social_globe_placements',
    'select interoom_private.social_globe_profile_result(auth.uid())',
  ]) await denies(() => asUser(42, sql));
  for (const sql of [
    'select public.social_globe_profile()',
    'select public.social_globe_city_search()',
    'select public.social_globe_save_profile(null,false)',
    "select public.social_globe_places('TR')",
    `select public.social_globe_directory('TR',${istanbul})`,
  ]) {
    await db.exec('begin;set local role anon');
    try { await denies(() => db.query(sql)); }
    finally { await db.exec('rollback'); }
  }
});

test('recommendations rank shared profile data and respect consent, blocks, and relationship status', async () => {
  const recommendations = (n, filter = 'all', search = '', page = 0) => rpc(n,
    'select public.social_recommendations($1,$2,$3) as value', [search, filter, page]);
  const details = (n, { interests = '', languages = '', subjects = '', experience = '', rooms = false, visible = true } = {}) => asUser(n,
    "select public.social_save_profile_details('',$1,$2,$3,true,$4,$5,$6)", [interests, languages, visible, subjects, experience, rooms]);
  const viewer = { interests: 'Engineering, Films', languages: 'English; Türkçe', subjects: 'IB, Chemistry', experience: 'Student exchange', rooms: true };
  await details(61, viewer);
  await details(62, { interests: 'engineering', languages: 'English', subjects: 'ib', experience: 'student exchange', rooms: true });
  await details(63, { interests: 'Engineering' });
  await details(64, { ...viewer, visible: false });
  await details(65, viewer);
  await details(66, viewer);
  await details(68, viewer);
  await details(69, { languages: 'English' });
  await details(70, { rooms: true });
  await db.query("insert into public.room_memberships(user_id,room_id) values ($1,'study-lounge'),($2,'study-lounge'),($3,'study-lounge')", [id(61),id(62),id(69)]);
  await db.query("insert into public.rooms(id,name,description,position) values('campus-isolated-fixture','Local fixture','',100)");
  await db.query("insert into public.room_memberships(user_id,room_id) values ($1,'campus-isolated-fixture'),($2,'campus-isolated-fixture')", [id(61),id(70)]);
  await block(65, 61, true);
  await action(61, 66, 'request');
  await action(66, 61, 'accept');
  await action(66, 67, 'request');
  await action(67, 66, 'accept');
  await action(61, 68, 'request');

  const first = await recommendations(61);
  assert.deepEqual(first.items.map(item => item.id).sort(), [14, 62, 63, 67, 69].map(id));
  assert.equal(first.items[0].id, id(62));
  assert.deepEqual(first.items.find(item => item.id === id(14)).reasons, ['Both speak Türkçe']);
  assert.deepEqual(first.items[0].reasons, [
    'Both study IB', 'Shared interest: Engineering', 'Both speak English',
    'Shared international experience: Student exchange', 'Shared discussion room',
  ]);
  assert.deepEqual((await recommendations(61, 'friends')).items.map(item => item.reasons), [['Mutual friends']]);
  assert.deepEqual((await recommendations(61, 'communities')).items.map(item => item.id), [id(62)]);
  assert.deepEqual((await recommendations(61, 'subjects', '@friend_62')).items.map(item => item.id), [id(62)]);
  assert.deepEqual((await recommendations(61)).items, first.items);
  assert.ok(!JSON.stringify(first.items).includes('study-lounge'));
  assert.ok(!JSON.stringify(first.items).includes('weekly_order'));
  assert.ok(!JSON.stringify(first.items).includes('@example.invalid'));

  await save(61, 'Updated profile', viewer.interests, viewer.languages);
  assert.equal((await directory(61)).own.subjects, viewer.subjects);
  await details(66, { ...viewer, visible: false });
  assert.deepEqual((await recommendations(61, 'friends')).items, []);
  await invalid(() => details(61, { subjects: 'a'.repeat(161) }));
  await invalid(() => recommendations(61, 'unknown'));
  for (const n of [null, 79, 80, 99, 100]) await denies(() => recommendations(n));
});

test('client sends only permitted profile fields and preserves failed operations as failures', async () => {
  let call; const api = createMembersApi({ rpc: async (name, value) => { call = { name, value }; return name === 'social_friend_action' ? { error: { code: '42501' } } : { data: null }; } });
  await api.save({ bio: 'hello', interests: '', languages: '', discoverable: true, allow_requests: true, user_id: 'forged' });
  assert.equal('user_id' in call.value, false);
  await api.countries();
  assert.deepEqual(call, { name: 'social_globe_countries', value: undefined });
  await api.listCountry('TR', 'school', 1);
  assert.deepEqual(call, { name: 'social_country_directory', value: { country_code: 'TR', search_text: 'school', page_number: 1 } });
  await api.recommend('Anna', 'languages', 2);
  assert.deepEqual(call, { name: 'social_recommendations', value: { search_text: 'Anna', match_filter: 'languages', page_number: 2 } });
  await api.save({ bio: '', interests: '', languages: '', discoverable: true, allow_requests: true, subjects: 'IB', user_id: 'forged' });
  assert.equal(call.name, 'social_save_profile_details');
  assert.equal(call.value.p_subjects, 'IB');
  assert.equal('user_id' in call.value, false);
  await assert.rejects(() => api.act('peer', 'accept'));
  assert.equal(memberError({ message: 'secret database detail' }).includes('secret'), false);
  assert.equal(notificationLabel({ kind: 'friend_request', name: 'Student' }), 'Student sent you a friend request');
  assert.equal(notificationLabel({ kind: 'friend_accepted', name: 'Student' }), 'Student accepted your friend request');
});

test('profile privacy keeps optional fields saved but removes them before peer search and matching', async () => {
  const visibility = (n, visible) => asUser(n,
    "select public.social_save_profile_visibility('Local bio','Local microscopy','Local dialect',true,true,'Microscopy club','Local exchange',false,$1)",
    [visible]);
  const rec = (n, filter, term = '') => rpc(n, 'select public.social_recommendations($1,$2,0) as value', [term, filter]);
  await visibility(74, true);
  await visibility(75, true);
  assert.deepEqual((await directory(74, 'Microscopy club')).items.map(item => item.id), [id(75)]);
  assert.equal((await rec(74, 'subjects')).items[0].subjects, 'Microscopy club');
  await visibility(75, false);
  assert.deepEqual((await directory(74, 'Microscopy club')).items, []);
  const hidden = (await directory(74, '@friend_75')).items[0];
  assert.equal(hidden.id, id(75));
  for (const field of ['bio','interests','languages','subjects']) assert.equal(hidden[field], '');
  assert.deepEqual((await rec(74, 'subjects')).items, []);
  assert.deepEqual((await rec(75, 'experience')).items, []);
  assert.equal((await directory(75)).own.subjects, 'Microscopy club');
  assert.equal((await directory(75)).own.show_optional_details, false);
  assert.deepEqual(await asUser(74, 'select subjects from public.member_details where user_id=$1', [id(75)]), []);
  await visibility(75, true);
  assert.equal((await rec(74, 'subjects')).items[0].id, id(75));
});

const preview = (viewer, target) => rpc(viewer, 'select public.member_mini_profile($1) as value', [id(target)]);

test('mini-profiles return viewer-specific actions and fail closed on private or blocked profiles', async () => {
  await save(91, 'Only mine', 'Hidden hobby', '', false, false);
  await denies(() => preview(92, 91));
  const own = await preview(91, 91);
  assert.equal(own.bio, 'Only mine');
  assert.equal(own.relationship, 'self');
  assert.equal(own.can_message || own.allow_requests, false);
  await save(91, 'Only mine', 'Hidden hobby', '', true, false);
  await db.query('update public.member_details set show_optional_details=false where user_id=$1', [id(91)]);
  await asUser(91, 'select public.dm_set_preferences(false,false)');
  const hidden = await preview(92, 91);
  assert.equal(hidden.bio, null);
  assert.equal(hidden.interests, null);
  assert.equal(hidden.can_message, false);
  assert.equal(hidden.allow_requests, false);
  assert.ok(Array.isArray(hidden.badges));
  assert.equal('school' in hidden || 'email' in hidden, false);
  await action(91, 92, 'request');
  assert.equal((await preview(92, 91)).relationship, 'incoming');
  assert.equal((await preview(91, 92)).relationship, 'outgoing');
  await action(92, 91, 'accept');
  assert.equal((await preview(91, 92)).relationship, 'friends');
  await block(92, 91, true);
  await denies(() => preview(91, 92));
  await denies(() => preview(92, 91));
  await denies(() => preview(99, 91));
  await denies(() => preview(92, 99));
});

test('only distinct peer likes on visible public posts contribute to profile reputation', async () => {
  const [post] = await asUser(93, "insert into public.posts(room_id,body) values('general','Public question') returning id");
  const like = n => asUser(n, 'insert into public.reactions(post_id) values($1)', [post.id]);
  const score = async () => (await preview(94, 93)).reputation;
  assert.deepEqual(await score(), { posts: 1, replies: 0, reputation: 0 });
  await denies(() => like(93));
  await like(94);
  await assert.rejects(() => like(94), e => e.code === '23505');
  assert.equal((await score()).reputation, 2);
  await asUser(94, 'delete from public.reactions where post_id=$1', [post.id]);
  assert.equal((await score()).reputation, 0);
  await like(94);
  await like(95);
  assert.equal((await score()).reputation, 4);
  await db.query('update public.posts set moderated=true where id=$1', [post.id]);
  assert.deepEqual(await score(), { posts: 0, replies: 0, reputation: 0 });
  assert.deepEqual((await preview(94, 93)).recent_posts, []);
});
