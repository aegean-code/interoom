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
  assert.deepEqual(await as(1, 'select name,country,school from public.profiles'), [{ name: 'Legacy User', country: '', school: '' }]);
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
  assert.deepEqual(await as(3, 'select * from public.student_verifications where user_id=auth.uid()'), []);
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

test('verified campus dots retain their coordinates without private counts or directory access below the threshold', async () => {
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
  const publicGroup = await directory(campus.id);
  assert.equal(publicGroup.total, 3);
  assert.deepEqual(publicGroup.place.campus, { name: campus.name, label: '' });
  assert.equal((await directory(nearby.id)).total, 0);
  assert.equal((await directory(null)).items.filter(item => item.school).length, 3);
  await as(6, "select public.social_save_profile('','','',false,true)");
  assert.equal((await places())[0].schools.length, 0);
  assert.deepEqual((await places())[0].campuses.map(item => item.count), [null, null]);
  assert.equal((await directory(campus.id)).total, 0);
  await as(6, "select public.social_save_profile('','','',true,true)");
  await as(7, 'select public.dm_set_block($1,true)', [user(1)]);
  assert.equal((await places())[0].schools.length, 0);
  assert.deepEqual((await places())[0].campuses.map(item => item.count), [null, null]);
  assert.equal((await directory(campus.id)).total, 0);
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
