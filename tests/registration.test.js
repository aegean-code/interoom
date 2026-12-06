import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';

const db = new PGlite();
const user = n => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const addIdentity = (n, provider, confirmed = true) => db.query(
  'insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1,$2,case when $3 then now() end,$4,$5)',
  [user(n), `registration${n}@example.invalid`, confirmed, { provider }, { registration_exempt: true, onboarding_complete: true }],
);
async function as(n, sql, args = []) {
  await db.exec(`begin; set local role ${n === null ? 'anon' : 'authenticated'}`);
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [n === null ? '' : user(n)]);
    const result = await db.query(sql, args);
    await db.exec('commit');
    return result.rows;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}
const rpc = async (n, sql, args) => (await as(n, sql, args))[0].value;
const status = n => rpc(n, 'select public.registration_status() as value');
const save = (n, { country = 'KG', id = null, name = 'Local College', city = 'Bishkek', campus = '', share = false } = {}) => as(n,
  "select public.registration_save('Local Member',null,$1,$2,$3,'university',$4,$5,$6)", [country, id, name, city, campus, share]);
const denied = action => assert.rejects(action, e => e.code === '42501');
const invalid = action => assert.rejects(action, e => e.code === '22023');

before(async () => {
  await db.exec(`create role anon; create role authenticated; create schema auth; grant usage on schema auth to anon,authenticated;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(),
      deleted_at timestamptz, is_anonymous boolean default false, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create publication supabase_realtime;`);
  await db.exec(storageFixture);
  const root = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(root)).filter(file => file.endsWith('.sql')).sort();
  const snapshot = files.findIndex(file => file.includes('required_registration'));
  for (const file of files.slice(0, snapshot)) await db.exec(await readFile(new URL(file, root), 'utf8'));
  await addIdentity(1, 'google');
  await addIdentity(2, 'email', false);
  await db.query("insert into public.profiles(id,name) values($1,'Legacy User')", [user(1)]);
  await db.query("insert into public.posts(author_id,room_id,body) values($1,'general','Legacy content')", [user(1)]);
  for (const file of files.slice(snapshot)) await db.exec(await readFile(new URL(file, root), 'utf8'));
  await addIdentity(3, 'google');
  await addIdentity(4, 'email', false);
  await addIdentity(5, 'email');
});
after(() => db.close());

test('the snapshot exempts legacy Auth identities and preserves existing profiles and content', async () => {
  for (const n of [1, 2]) assert.deepEqual(await status(n), { required: false, complete: true, institution: null });
  assert.deepEqual(await as(1, 'select name,country from public.profiles'), [{ name: 'Legacy User', country: '' }]);
  assert.equal(await rpc(1, 'select public.own_profile_school() as value'), '');
  await denied(() => as(1, 'select school from public.profiles'));
  await denied(() => as(null, 'select public.own_profile_school()'));
  assert.deepEqual(await as(1, 'select body from public.posts'), [{ body: 'Legacy content' }]);
  await as(1, "update public.profiles set school='Optional school',country='Kyrgyzstan' where id=auth.uid()");
  await db.query('update auth.users set email_confirmed_at=now() where id=$1', [user(2)]);
  await as(2, "insert into public.profiles(id,name) values(auth.uid(),'Legacy email')");
  assert.ok(await rpc(2, 'select interoom_private.dm_is_member() as value'));
});

test('new Google and email accounts cannot bypass the gate using metadata, direct profile writes, or community APIs', async () => {
  for (const n of [3, 4]) {
    assert.deepEqual(await status(n), { required: true, complete: false, institution: null });
    assert.deepEqual(await as(n, 'select body from public.posts'), []);
    assert.deepEqual(await as(n, 'select name from public.profiles'), []);
    await denied(() => as(n, "insert into public.profiles(id,name,school,country) values(auth.uid(),'Bypass','Real school','Kyrgyzstan')"));
    await denied(() => as(n, "insert into public.posts(room_id,body) values('general','Blocked')"));
    await denied(() => as(n, 'select public.dm_inbox()'));
    await denied(() => as(n, 'select public.social_directory()'));
    await denied(() => as(n, 'select public.social_globe_countries()'));
  }
  await denied(() => status(null));
  await denied(() => save(4));
  await denied(() => as(3, "select public.registration_save_optional('Bypass',null,'','')"));
  await denied(() => as(3, 'select * from interoom_private.registration_exemptions'));
});

test('listed entries are searchable, missing entries are reviewed privately, and school selection never grants a badge', async () => {
  const catalog = await as(null, "select * from public.search_institutions('KG','bishkek')");
  assert.ok(catalog.some(item => item.kind === 'school'));
  assert.ok(catalog.some(item => item.kind === 'university'));
  const listed = catalog.find(item => item.kind === 'school');
  await invalid(() => save(3, { country: 'ZZ', id: listed.id }));
  await invalid(() => save(3, { country: 'US', id: listed.id }));
  for (const name of ['', '   ', 'n/a', 'TBD', '???', '0000', 'placeholder']) await invalid(() => save(3, { name }));
  await save(3, { id: listed.id, share: true });
  assert.equal((await status(3)).institution.id, listed.id);
  assert.equal((await status(3)).institution.share_campus, true);
  assert.ok(await rpc(3, 'select interoom_private.dm_is_member() as value'));
  assert.deepEqual(await as(3, 'select user_id from public.student_verifications where user_id=auth.uid()'), []);
  await as(3, "insert into public.posts(room_id,body) values('general','Can participate')");
  await denied(() => as(3, "update public.profiles set school='' where id=auth.uid()"));

  await db.query('update auth.users set email_confirmed_at=now() where id=$1', [user(4)]);
  await save(4, { name: 'Local Review College' });
  const pending = (await status(4)).institution;
  assert.equal(pending.listed, false);
  assert.deepEqual(await as(null, "select * from public.search_institutions('KG','Local Review College')"), []);
  await invalid(() => save(5, { id: pending.id }));
  await save(5, { name: ' Local   Review College ' });
  assert.equal((await status(5)).institution.id, pending.id);
  await save(4, { id: pending.id });
  assert.equal((await status(4)).complete, true);
  assert.equal((await db.query('select count(*)::int as n from public.profiles where id=$1',[user(4)])).rows[0].n, 1);
});

test('verified campus dots retain their coordinates with thresholded aggregates and no city or school member lookup', async () => {
  const [campus] = await as(null, "select * from public.search_institutions('KG','Bishkek International School')");
  const [nearby] = await as(null, "select * from public.search_institutions('KG','American University')");
  await save(3, { id: campus.id, share: false });
  for (let n = 6; n <= 13; n++) await addIdentity(n, 'google');
  for (const n of [6, 7, 8, 9]) await save(n, { id: campus.id, share: n !== 9 });
  for (const n of [10, 11]) await save(n, { id: nearby.id, share: true });
  for (const n of [12, 13]) await save(n, { name: 'Pending Local University', share: true });

  const places = () => rpc(1, "select public.social_globe_places('KG') as value");
  const directory = school => rpc(1, "select public.social_globe_directory('KG',1159150813,$1) as value", [school]);
  const [bishkek] = await places();
  assert.equal(bishkek.count, 5);
  assert.deepEqual(bishkek.schools, [{
    id: campus.id, label: campus.name, region: '', city: campus.city, kind: 'school',
    coordinates: [74.580401, 42.853891], count: 3,
  }]);
  assert.notDeepEqual(bishkek.coordinates, bishkek.schools[0].coordinates);
  assert.deepEqual(bishkek.campuses.map(({id, count}) => [id, count]), [[nearby.id, null], [campus.id, 3]]);
  assert.deepEqual(bishkek.campuses[0].coordinates, [74.627372, 42.811154]);
  assert.ok(!JSON.stringify(bishkek.campuses).includes('Pending Local University'));
  const byCountry = () => rpc(1, "select public.social_country_directory('KG') as value");
  assert.deepEqual(await directory(campus.id), await byCountry());
  assert.deepEqual(await directory(nearby.id), await byCountry());
  assert.deepEqual(await directory(null), await byCountry());
  assert.ok((await byCountry()).items.every(item => item.school === ''));
  assert.equal((await rpc(1, "select public.social_country_directory('KG','Pending Local University') as value")).total, 0);
  assert.equal(await rpc(3, 'select public.own_profile_school() as value'), campus.name);
  await denied(() => as(1, 'select school from public.profiles where id=$1', [user(3)]));
  await db.query('insert into public.student_verifications(user_id, school) values($1,$2)', [user(3), campus.name]);
  await denied(() => as(1, 'select school from public.student_verifications'));
  assert.deepEqual(await as(1, 'select user_id from public.student_verifications'), [{ user_id: user(3) }]);
  assert.equal((await byCountry()).items.find(item => item.id === user(3))?.verified_school, 'verified');
  await as(6, "select public.social_save_profile('','','',false,true)");
  assert.equal((await places())[0].schools.length, 0);
  assert.deepEqual((await places())[0].campuses.map(item => item.count), [null, null]);
  assert.deepEqual(await directory(campus.id), await byCountry());
  await as(6, "select public.social_save_profile('','','',true,true)");
  await as(7, 'select public.dm_set_block($1,true)', [user(1)]);
  assert.equal((await places())[0].schools.length, 0);
  assert.deepEqual((await places())[0].campuses.map(item => item.count), [null, null]);
  assert.deepEqual(await directory(campus.id), await byCountry());
});

test('countries and cities with public campuses are browsable without participating students', async () => {
  const countries = await rpc(1, 'select public.social_globe_countries() as value');
  assert.deepEqual(countries.find(item => item.code === 'JP'), { code: 'JP', label: 'Japan', count: 0 });
  assert.ok(!countries.some(item => item.code === 'US'));
  const [yokohama] = await rpc(1, "select public.social_globe_places('JP') as value");
  assert.equal(yokohama.label, 'Yokohama');
  assert.equal(yokohama.count, 0);
  assert.deepEqual(yokohama.schools, []);
  assert.equal(yokohama.campuses[0].label, 'Yokohama International School');
  assert.deepEqual(yokohama.campuses[0].coordinates, [139.665825, 35.429881]);
  assert.equal(yokohama.campuses[0].count, null);
  assert.deepEqual(await rpc(1, "select public.social_globe_places('US') as value"), []);
});

test('only admins can review locations and stale or invalid coordinate updates fail', async () => {
  await db.query('insert into interoom_private.admins(user_id) values($1)', [user(1)]);
  const list = n => rpc(n, "select public.campus_admin_list('Pending Local University',true,0) as value");
  await denied(() => list(6));
  await denied(() => list(null));
  const [campus] = await list(1);
  const review = (n, version, decision, city, lat, lon, source) => as(n,
    'select public.campus_admin_save($1,$2,$3,$4,$5,$6,$7)', [campus.id, version, decision, city, lat, lon, source]);
  await denied(() => review(6, 1, 'list', null, null, null, null));
  await invalid(() => review(1, 1, 'verify', 1159150813, 100, 74.580401, 'https://example.invalid'));
  await invalid(() => review(1, 1, 'verify', 1159147167, 42.853891, 74.580401, 'https://example.invalid'));
  await invalid(() => review(1, 1, 'verify', 1159150813, 42.853891, 74.580401, 'http://example.invalid'));
  await review(1, 1, 'list', null, null, null, null);
  await assert.rejects(() => review(1, 1, 'pending', null, null, null, null), e => e.code === '40001');
  assert.equal((await as(null, "select * from public.search_institutions('KG','Pending Local University')"))[0].id, campus.id);
  assert.equal((await list(1))[0].location_verified_at, null);

  const [real] = await rpc(1, "select public.campus_admin_list('Bishkek International School',false,0) as value");
  await as(1, 'select public.campus_admin_save($1,$2,$3,$4,$5,$6,$7)',
    [real.id, real.location_version, 'verify', real.city_id, real.latitude, real.longitude, real.location_source]);
  const [reviewed] = await rpc(1, "select public.campus_admin_list('Bishkek International School',false,0) as value");
  assert.equal(reviewed.location_version, real.location_version + 1);
  assert.equal(reviewed.location_source, real.location_source);
});

test('member reports are private, deduplicated and reviewable without an account action', async () => {
  const report = (author, target) => as(author, "insert into public.reports(target_kind,target_id,reason) values('user',$1,'Impersonation concern')", [user(target)]);
  await denied(() => report(1, 1));
  await denied(() => report(1, 999));
  await report(1, 3);
  await assert.rejects(() => report(1, 3), { code: '23505' });
  await denied(() => as(3, 'select * from public.reports'));
  await denied(() => as(3, "select public.trust_admin_queue('report','pending',0)"));

  const [institution] = await as(null, "select * from public.search_institutions('KG','Bishkek International School')");
  await save(5, { id: institution.id });
  await db.query('insert into interoom_private.admins(user_id) values($1)', [user(5)]);
  const { items } = await rpc(5, "select public.trust_admin_queue('report','pending',0) as value");
  const item = items.find(report => report.kind === 'user');
  assert.equal(item.author_id, user(3));
  assert.equal(item.reporter_id, user(1));
  assert.equal(item.body_snapshot, null);
  const review = action => as(5, "select public.trust_review_report($1,$2,$3,'Reviewed member report')", [item.id, item.version, action]);
  await invalid(() => review('hide'));
  await review('resolve');
  assert.equal((await rpc(5, "select public.trust_admin_queue('report','resolved',0) as value")).total, 1);
});

test('hidden profiles stay out of direct queries and message search until they publish visible content', async () => {
  await db.query("insert into public.student_verifications(user_id, school) values($1,'Local test school')", [user(6)]);
  await as(1, "select public.social_friend_action($1,'request')", [user(6)]);
  await as(6, "select public.social_friend_action($1,'accept')", [user(1)]);
  await as(6, "select public.social_save_profile('','','',false,true)");
  assert.deepEqual(await as(1, 'select id from public.profiles where id=$1', [user(6)]), []);
  assert.deepEqual(await as(1, 'select user_id from public.student_verifications where user_id=$1', [user(6)]), []);
  assert.ok(!(await rpc(1, 'select public.dm_search_members($1) as value', ['Local Member'])).some(item => item.id === user(6)));
  assert.deepEqual(await as(6, 'select id from public.profiles where id=auth.uid()'), [{ id: user(6) }]);
  await as(1, "insert into public.reports(target_kind,target_id,reason) values('user',$1,'Concern about a friend')", [user(6)]);
  await as(6, "insert into public.posts(room_id,body) values('general','Visible attribution test')");
  assert.deepEqual(await as(1, 'select id from public.profiles where id=$1', [user(6)]), [{ id: user(6) }]);
  assert.ok(!(await rpc(1, 'select public.dm_search_members($1) as value', ['Local Member'])).some(item => item.id === user(6)));
});

test('admins can add, import, verify, and correct catalog entries without changing membership', async () => {
  const fields = (name, city = 'Isolated Catalog City') => ({
    name, city, kind: 'school', country_code: 'GB', latitude: '51.5', longitude: '-0.12', source_url: 'https://example.org/campus',
  });
  const first = fields('Local Catalog Academy');
  const manage = (n, input, id = null, version = null, decision = 'pending', checked = false) => rpc(n,
    'select public.institution_admin_save($1,$2,$3,$4,$5) as value', [input, id, version, decision, checked]);
  const upload = (n, input, apply) => rpc(n, 'select public.institution_admin_import($1,$2) as value', [JSON.stringify(input), apply]);
  await denied(() => manage(6, first));
  await denied(() => upload(null, [first], false));
  await invalid(() => manage(1, { ...first, latitude: 'Infinity' }));
  await invalid(() => manage(1, { ...first, source_url: 'https://example.org@evil.example/campus' }));
  await invalid(() => manage(1, first, null, null, 'verify'));
  const id = await manage(1, first);
  await assert.rejects(() => manage(1, { ...first, name: 'LOCAL  CATALOG Academy' }), { code: '23505' });
  assert.deepEqual(await as(null, "select id from public.search_institutions('GB','Local Catalog Academy')"), []);
  const second = fields('Local Imported Academy');
  const rows = [first, second, { ...second, name: 'Local IMPORTED Academy' }, { ...fields('Bad Coordinates'), longitude: 'hello' }];
  assert.deepEqual((await upload(1, rows, false)).map(item => item.status), ['rejected', 'ready', 'rejected', 'rejected']);
  const list = term => rpc(1, 'select public.campus_admin_list($1,false,0) as value', [term]);
  assert.deepEqual(await list(second.name), []);
  assert.deepEqual((await upload(1, rows, true)).map(item => item.status), ['rejected', 'accepted', 'rejected', 'rejected']);
  const [imported] = await list(second.name);
  assert.equal(imported.proposed_latitude, 51.5);
  assert.equal(imported.location_verified_at, null);
  assert.equal(imported.listed, false);

  const [saved] = await list(first.name);
  assert.equal(await manage(1, first, id, saved.location_version, 'verify', true), id);
  const globe = await rpc(1, "select public.social_globe_places('GB') as value");
  const city = globe.find(item => item.label === first.city);
  assert.deepEqual(city.campuses[0].coordinates, [-0.12, 51.5]);
  assert.equal(city.count, 0);
  assert.deepEqual(city.schools, []);
  assert.equal((await db.query('select id from public.rooms where id = $1', ['campus-' + id])).rows.length, 0);
  const [verified] = await list(first.name);
  await assert.rejects(() => manage(1, first, id, saved.location_version, 'pending'), { code: '40001' });
  await manage(1, { ...first, name: 'Corrected Catalog Academy', longitude: '-0.13' }, id, verified.location_version, 'verify', true);
  const [corrected] = await list('Corrected Catalog Academy');
  assert.equal(corrected.id, id);
  assert.equal(corrected.longitude, -0.13);
});

test('founding, contributor and configurable early supporter awards enforce distinct eligibility and audit', async () => {
  const readBadges = (n, targets) => rpc(n, 'select public.member_badges($1) as value', [targets.map(user)]);
  const change = (n, target, badge, award = true) => as(n,
    "select public.badge_admin_change($1,$2,$3,'Reviewed community contributions')", [user(target), badge, award]);
  const cutoff = (n, date) => as(n, 'select public.badge_set_cutoff($1)', [date]);
  const initial = await readBadges(1, [3]);
  assert.ok(initial[user(3)].includes('founding_member'));
  await db.query('delete from public.student_verifications where user_id=$1', [user(3)]);
  assert.deepEqual((await readBadges(1, [3]))[user(3)], ['founding_member']);
  await denied(() => readBadges(null, [3]));
  await denied(() => change(3, 3, 'community_contributor'));
  await denied(() => change(1, 1, 'community_contributor'));
  await denied(() => as(1, "select public.set_school_ambassador($1,'Local School')", [user(1)]));
  await denied(() => as(1, 'select * from interoom_private.member_badge_events'));
  await invalid(() => change(1, 3, 'founding_member', false));
  await invalid(() => change(1, 3, 'early_supporter'));
  await denied(() => cutoff(3, '2024-01-01'));
  await db.query("update auth.users set created_at = '2023-06-01T00:00:00Z' where id=$1", [user(3)]);
  await db.query("update auth.users set created_at = '2024-01-01T00:00:00Z' where id=$1", [user(5)]);
  await cutoff(1, '2024-01-01');
  await invalid(() => change(1, 5, 'early_supporter'));
  await change(1, 3, 'early_supporter');
  await assert.rejects(() => cutoff(1, '2024-01-02'), { code: '40001' });
  await change(1, 3, 'community_contributor');
  await change(1, 3, 'community_contributor');
  assert.deepEqual((await readBadges(3, [3]))[user(3)], ['community_contributor','early_supporter','founding_member']);
  await as(3, 'select public.dm_set_block($1,true)', [user(1)]);
  assert.deepEqual(await readBadges(1, [3]), {});
  await as(3, 'select public.dm_set_block($1,false)', [user(1)]);
  await change(1, 3, 'community_contributor', false);
  const audit = await db.query("select action from interoom_private.member_badge_events where member_id=$1 and badge='community_contributor' order by id", [user(3)]);
  assert.deepEqual(audit.rows.map(row => row.action), ['award','revoke']);
});

test('Founding Member is capped at one hundred permanent slots even after account deletion', async () => {
  const previous = (await db.query("select count(*)::int as total from interoom_private.member_achievements where badge='founding_member'")).rows[0].total;
  const people = Array.from({ length: 103 }, (_, i) => user(i + 100));
  await db.query(`insert into auth.users(id,email_confirmed_at) select id,now() from unnest($1::uuid[]) id`, [people]);
  await db.query(`insert into interoom_private.registration_exemptions select id from unnest($1::uuid[]) id`, [people]);
  await db.query(`insert into public.profiles(id,name) select id,'Local Badge Fixture' from unnest($1::uuid[]) id`, [people]);
  await db.query(`insert into public.student_verifications(user_id,school) select id,'Fixture school' from unnest($1::uuid[]) id`, [people]);
  const { rows } = await db.query("select user_id,founding_slot from interoom_private.member_achievements where badge='founding_member' order by founding_slot");
  assert.equal(rows.length,100);
  assert.equal(rows[previous].user_id,people[0]);
  assert.equal(rows[99].user_id,people[99-previous]);
  await db.query('delete from auth.users where id=$1', [people[0]]);
  await db.query("update public.student_verifications set school='Fixture school corrected' where user_id=$1", [people.at(-1)]);
  const after = await db.query("select user_id from interoom_private.member_achievements where badge='founding_member' order by founding_slot");
  assert.equal(after.rows.length,100);
  assert.equal(after.rows[previous].user_id,null);
  assert.ok(!after.rows.some(row => row.user_id === people.at(-1)));
});

test('public institution discovery searches cities and countries and labels participation without affiliation data', async () => {
  const search = (term, n = null) => rpc(n, 'select public.institution_directory($1,0) as value', [term]);
  const japan = await search('Japan Yokohama');
  assert.equal(japan[0].name, 'Yokohama International School');
  assert.equal(japan[0].verified_location, true);
  assert.equal(japan[0].campus_enabled, false);
  assert.ok(japan[0].globe_city_id);
  const usa = await search('USA Cambridge');
  assert.equal(usa[0].name, 'Massachusetts Institute of Technology');
  assert.equal(usa[0].verified_location, false);
  assert.equal(usa[0].globe_city_id, null);
  assert.deepEqual(await search('Local Imported Academy'), [], 'pending imports are private');
  const [institution] = await search('Bishkek International');
  await as(1, "select public.campus_enable($1,'Public information for this fixture')", [institution.id]);
  const [withCommunity] = await search('Bishkek Kyrgyzstan International');
  assert.ok(withCommunity.campus_enabled);
  assert.deepEqual(Object.keys(withCommunity).sort(),
    ['id','name','kind','city','campus','country_code','country','verified_location','globe_city_id','campus_enabled'].sort());
  assert.deepEqual(await search('%'), []);
  await denied(() => as(null, "select public.social_globe_places('KG')"));
});

test('invitations attribute only first completed registrations, suppress aliases and count verified students privately', async () => {
  const invite = n => rpc(n, 'select public.member_invitation_dashboard() as value');
  const first = await invite(1);
  assert.deepEqual(await invite(1), first);
  assert.notEqual((await invite(3)).code, first.code);
  await denied(() => invite(null));
  await denied(() => as(1, 'select * from interoom_private.member_referrals'));
  await denied(() => as(3, 'select public.member_invitation_admin_summary()'));
  const school = (await as(null, "select * from public.search_institutions('KG','bishkek')"))[0];
  const apply = (n, code = first.code, country = 'KG') => as(n, `select public.registration_save_invited(
    'Referred Student', null, $1, $2, null, null, null, null, false, $3)`, [country, school.id, code]);

  await addIdentity(91, 'google');
  await addIdentity(92, 'email', false);
  await db.query("update auth.users set email = 'A.Lias+one@gmail.com' where id=$1", [user(91)]);
  await db.query("update auth.users set email = 'alias+two@googlemail.com' where id=$1", [user(92)]);
  await invalid(() => apply(91, first.code, 'ZZ'));
  await denied(() => apply(92));
  await apply(91);
  await apply(91, (await invite(3)).code);
  await db.query('update auth.users set email_confirmed_at=now() where id=$1', [user(92)]);
  await apply(92);
  assert.deepEqual(await invite(1), first);
  assert.equal((await db.query('select count(*)::int as total from interoom_private.member_referrals')).rows[0].total, 1);
  assert.equal((await status(92)).complete, true);

  for (const n of [91, 92]) {
    await db.query('insert into public.student_verifications(user_id, school) values($1,$2)', [user(n), school.name]);
  }
  assert.equal((await invite(1)).successful, 1);
  assert.equal((await invite(3)).successful, 0);
  assert.equal((await invite(91)).successful, 0);
});

test('the 2.1 institution batch passes server preview and stays private until a location is approved', async () => {
  const { parseInstitutionCsv } = await import('../src/institution-csv.js');
  const csv = await readFile(new URL('../docs/data/interoom-2.1-institutions.csv', import.meta.url), 'utf8');
  const entries = parseInstitutionCsv(csv);
  assert.equal(entries.length, 100);
  const input = JSON.stringify(entries);
  const upload = apply => rpc(1, 'select public.institution_admin_import($1,$2) as value', [input, apply]);
  const preview = await upload(false);
  assert.deepEqual(preview.filter(item => item.status !== 'ready'), []);
  assert.equal((await upload(true)).filter(item => item.status === 'accepted').length, entries.length);
  assert.equal((await upload(false)).filter(item => item.status === 'rejected').length, entries.length);
  assert.deepEqual(await as(null, "select id from public.search_institutions('SG','Dulwich')"), []);
  const [campus] = await rpc(1, "select public.campus_admin_list('Dulwich',false,0) as value");
  assert.equal(campus.listed, false);
  assert.equal(campus.location_verified_at, null);
  const entry = entries.find(item => item.name.includes('Dulwich'));
  await rpc(1, "select public.institution_admin_save($1,$2,$3,'verify',true) as value",
    [entry, campus.id, campus.location_version]);
  const places = await rpc(1, "select public.social_globe_places('SG') as value");
  const point = places.flatMap(place => place.campuses).find(item => item.id === campus.id);
  assert.deepEqual(point?.coordinates, [Number(entry.longitude), Number(entry.latitude)]);
});
