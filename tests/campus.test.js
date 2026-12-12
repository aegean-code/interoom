import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';

const db = new PGlite();
const id = n => `87000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let first, second, room, otherRoom, post, report;
const denied = { code: '42501' };
const stale = { code: '40001' };

async function as(n, sql, args = [], role = 'authenticated') {
  await db.exec(`begin; set local role ${role}`);
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [n ? id(n) : '']);
    const result = await db.query(sql, args);
    await db.exec('commit');
    return result.rows;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}
const rpc = async (n, sql, args) => (await as(n, sql, args))[0]?.value;
const saveReply = (n, postId, body, images, { parent = null, request = null, reply = null, edited = null } = {}) =>
  rpc(n, 'select public.save_reply($1,$2,$3,$4,$5,$6,$7) as value', [postId, body, images, parent, request, reply, edited]);
const visibleImage = (n, image, role = 'authenticated') => as(n, 'select id from public.post_images where id=$1', [image], role);
async function stageImage(n, ready = true) {
  const { rows: [{ value }] } = await db.query('select public.post_image_reserve($1) as value', [id(n)]);
  if (ready) await db.query('update public.post_images set ready_at=now() where id=$1', [value]);
  return value;
}
const directory = n => rpc(n, "select public.campus_directory(null,'',0) as value");
const request = (n, target = room) => as(n, 'select public.campus_request_access($1)', [target]);
const join = (n, target = room) => as(n, 'insert into public.room_memberships(room_id) values($1)', [target]);
const reviewAccess = (n, target, version, action, space = room) => as(n,
  'select public.campus_review_access($1,$2,$3,$4)', [space, id(target), version, action]);
const selectPosts = n => as(n, 'select body from public.posts where room_id = $1', [room]);
const enroll = (n, institution) => as(n,
  "select public.registration_save($1,$2,'KG',$3,null,null,null,null,false)", [`Local student ${n}`, `campus_member_${n}`, institution]);
const findInstitution = async name => (await as(null, "select id from public.search_institutions('KG',$1)", [name], 'anon'))[0].id;

before(async () => {
  await db.exec(`create role anon; create role authenticated; create schema auth; grant usage on schema auth to anon,authenticated;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, created_at timestamptz default now(),
      deleted_at timestamptz, is_anonymous boolean default false, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create publication supabase_realtime;`);
  await db.exec(storageFixture);
  const root = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(root)).filter(file => file.endsWith('.sql')).sort();
  for (const file of files) await db.exec(await readFile(new URL(file, root), 'utf8'));

  first = await findInstitution('Bishkek International School');
  second = await findInstitution('American University');
  room = `campus-${first}`;
  otherRoom = `campus-${second}`;
  for (let n = 1; n <= 9; n++) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [id(n), `campus-${n}@example.invalid`]);
    await enroll(n, n === 9 ? second : first);
  }
  await db.query('insert into interoom_private.admins(user_id) values($1)', [id(1)]);
});
after(() => db.close());

test('only administrators enable communities, and the directory exposes public school information without membership lists', async () => {
  const enable = (n, institution) => as(n, 'select public.campus_enable($1,$2)', [institution, 'Community information']);
  await assert.rejects(() => enable(2, first), denied);
  await enable(1, first);
  await enable(1, first);
  await enable(1, second);
  const items = await directory(2);
  assert.deepEqual(items.map(item => item.room_id), [room, otherRoom]);
  assert.equal(items[0].linked, true);
  assert.equal(items[0].joined, false);
  assert.equal(items[0].application_status, null);
  assert.equal(items[0].can_manage, false);
  assert.deepEqual(await as(null, 'select id from public.rooms where id=$1', [room], 'anon'), []);
  assert.deepEqual(await as(null, "select id from public.rooms where id='general'", [], 'anon'), [{ id: 'general' }]);
  await assert.rejects(() => as(null, "select public.campus_directory(null,'',0)", [], 'anon'), denied);
  await assert.rejects(() => as(2, 'select * from interoom_private.campus_applications'), denied);
});

test('a linked institution and existing badge require campus approval before joining or reading content', async () => {
  await db.query("insert into public.student_verifications(user_id,school) values($1,'Bishkek International School')", [id(3)]);
  await assert.rejects(() => join(3), denied);
  await assert.rejects(() => request(9), denied);
  await request(2);
  await request(2);
  await request(3);
  await assert.rejects(() => join(2), denied);
  await assert.rejects(() => reviewAccess(2, 3, 1, 'approve'), denied);
  const queue = await rpc(1, 'select public.campus_applications($1,0) as value', [room]);
  assert.equal(queue.length, 2);
  assert.equal(queue.find(item => item.user_id === id(3)).verified_student, true);
  assert.ok(!JSON.stringify(queue).includes('@example.invalid'));
  await reviewAccess(1, 2, 1, 'approve');
  await reviewAccess(1, 3, 1, 'approve');
  await assert.rejects(() => reviewAccess(1, 3, 1, 'decline'), stale);
  await join(2);
  [post] = await as(2, "insert into public.posts(room_id,body) values($1,'Private discussion @campus_member_9') returning id", [room]);
  await as(2, "insert into public.replies(post_id,body) values($1,'Private reply')", [post.id]);
  assert.deepEqual(await selectPosts(3), [], 'approved accounts must join');
  await join(3);
  assert.equal((await selectPosts(3)).length, 1);
  const campusPreview = await rpc(3, 'select public.member_mini_profile($1) as value', [id(2)]);
  assert.deepEqual(campusPreview.recent_posts, []);
  assert.deepEqual(campusPreview.reputation, { posts: 0, replies: 0, reputation: 0 });
  assert.deepEqual(await selectPosts(9), []);
  assert.deepEqual(await as(9, 'select id from public.replies where post_id = $1', [post.id]), []);
  await assert.rejects(() => as(9, "insert into public.replies(post_id,body) values($1,'Foreign reply')", [post.id]), denied);
  await assert.rejects(() => as(9, "insert into public.reports(target_kind,target_id,reason) values('post',$1,'Foreign report')", [post.id]), denied);
  await assert.rejects(() => as(2, "insert into public.messages(room_id,body) values($1,'Campus chat')", [room]), denied);
  assert.equal((await db.query('select count(*)::int as n from public.room_activity where room_id=$1', [room])).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from public.notifications where post_id=$1', [post.id])).rows[0].n, 0);
});

test('campus membership directories respect discovery and blocks, and leaving preserves discussions', async () => {
  for (const n of [4, 5, 6]) {
    await request(n);
    await reviewAccess(1, n, 1, 'approve');
    await join(n);
  }
  const members = n => rpc(n, 'select public.campus_members($1,0) as value', [room]);
  assert.deepEqual((await members(2)).map(item => item.id), [3, 4, 5, 6].map(id));
  await as(3, "select public.social_save_profile('','','',false,true)");
  assert.deepEqual((await members(2)).map(item => item.id), [4, 5, 6].map(id));
  await as(2, 'select public.dm_set_block($1,true)', [id(4)]);
  assert.deepEqual(await members(2), []);
  await assert.rejects(() => members(9), denied);
  await as(2, 'delete from public.room_memberships where room_id=$1', [room]);
  assert.deepEqual(await selectPosts(2), []);
  assert.deepEqual(await selectPosts(4), [], 'blocked authors stay out of Campus feeds');
  assert.equal((await selectPosts(5)).length, 1);
  await as(2, 'select public.dm_set_block($1,false)', [id(4)]);
  await join(2);
  assert.equal((await selectPosts(2)).length, 1);
});

test('explicit ambassador assignments restrict pinning and report decisions to the assigned campus', async () => {
  await as(1, "select public.set_school_ambassador($1,'Bishkek International School')", [id(2)]);
  const pin = (n, target = room) => as(n, 'select public.campus_pin_post($1,$2,true)', [target, post.id]);
  await assert.rejects(() => pin(2), denied);
  await reviewAccess(1, 2, 2, 'assign_moderator');
  await assert.rejects(() => reviewAccess(2, 3, 2, 'assign_moderator'), denied);
  await assert.rejects(() => pin(2, otherRoom), denied);
  await assert.rejects(() => as(3, 'update public.posts set campus_pinned_at=now() where id=$1', [post.id]), denied);
  await pin(2);
  assert.ok((await as(3, 'select campus_pinned_at from public.posts where id = $1', [post.id]))[0].campus_pinned_at);

  await as(3, "insert into public.reports(target_kind,target_id,reason) values('post',$1,'Campus report test')", [post.id]);
  await as(4, "insert into public.reports(target_kind,target_id,reason) values('reply',(select id from public.replies where post_id=$1),'Campus reply report')", [post.id]);
  const reports = n => rpc(n, 'select public.campus_reports($1,0) as value', [room]);
  await assert.rejects(() => reports(9), denied);
  const queue = await reports(2);
  assert.equal(queue.length, 2);
  assert.equal(queue.every(item => !item.may_review && !Object.hasOwn(item, 'reporter_id')), true);
  report = (await reports(1)).find(item => item.kind === 'post');
  const decide = (n, item, action) => as(n,
    "select public.trust_review_report($1,$2,$3,'Reviewed the reported fixture')", [item.id, item.version, action]);
  await assert.rejects(() => decide(2, report, 'hide'), denied);

  await as(1, "select public.set_school_ambassador($1,'Bishkek International School')", [id(4)]);
  await reviewAccess(1, 4, 2, 'assign_moderator');
  await decide(4, report, 'hide');
  assert.deepEqual(await selectPosts(3), []);
  await decide(4, { ...report, version: report.version + 1 }, 'restore');
  assert.equal((await selectPosts(3)).length, 1);
  await as(1, 'select public.set_school_ambassador($1,null)', [id(2)]);
  await assert.rejects(() => pin(2), denied);
});

test('changing the linked institution revokes existing private access and cannot reactivate it on return', async () => {
  await enroll(3, second);
  assert.deepEqual(await selectPosts(3), []);
  await enroll(3, first);
  assert.deepEqual(await selectPosts(3), []);
  assert.equal((await directory(3)).find(item => item.room_id === room).application_status, 'revoked');
  assert.equal((await db.query('select body from public.posts where id=$1', [post.id])).rows[0].body, 'Private discussion @campus_member_9');
});

test('indexed post search ranks titles, matches reply prefixes and respects all room boundaries', async () => {
  const search = (n, term, target = null, scope = 'recent', sort = 'relevance') =>
    rpc(n, 'select public.search_post_ids($1,$2,$3,$4) as value', [term, target, scope, sort]);
  const [title] = await as(2, "insert into public.posts(room_id,title,body) values('general','Calculus','Exam preparation') returning id");
  const [reply] = await as(9, "insert into public.posts(room_id,body) values('study-lounge','Exam preparation') returning id");
  await as(9, "insert into public.replies(post_id,body) values($1,'Calculus exercises')", [reply.id]);
  assert.deepEqual(await search(9, 'CaLC'), [title.id, reply.id]);
  assert.deepEqual(await search(9, 'calc', null, 'recent', 'latest'), [reply.id, title.id]);
  assert.deepEqual(await search(9, 'calc', 'study-lounge'), [reply.id]);
  assert.deepEqual(await search(9, '%_'), []);
  assert.deepEqual(await search(9, 'calc', null, 'saved'), []);
  await as(9, 'insert into public.post_bookmarks(post_id) values($1)', [title.id]);
  assert.deepEqual(await search(9, 'calc', null, 'saved'), [title.id]);
  await as(2, 'select public.dm_set_block($1,true)', [id(9)]);
  assert.deepEqual(await search(9, 'calc'), [reply.id]);
  assert.deepEqual(await search(2, 'calc'), [title.id]);
  await as(2, 'select public.dm_set_block($1,false)', [id(9)]);
  await db.query('update public.replies set moderated=true where post_id=$1', [reply.id]);
  assert.deepEqual(await search(9, 'calc'), [title.id]);
  assert.deepEqual(await search(9, 'private', room), []);
  assert.deepEqual(await search(3, 'private', room), [], 'revoked membership');
  assert.deepEqual(await search(2, 'private', room), [post.id]);
  assert.deepEqual(await search(2, 'private'), [], 'Campus stays out of the public feed');
  assert.deepEqual(await search(2, 'private', null, 'joined'), [post.id]);
  await assert.rejects(() => as(null, "select public.search_post_ids('private')", [], 'anon'), denied);
});

test('ranking uses distinct visible participants and retains the original reaction time', async () => {
  const feed = (n, order, target = 'culture-exchange') =>
    rpc(n, "select public.feed_post_ids($1,'recent',$2) as value", [target, order]);
  const [old] = await as(2, "insert into public.posts(room_id,body) values('culture-exchange','Archived topic') returning id");
  const [recent] = await as(9, "insert into public.posts(room_id,body) values('culture-exchange','Current topic') returning id");
  await db.query("update public.posts set created_at=now()-interval '30 days' where id=$1", [old.id]);
  for (const n of [3, 5]) {
    const [reply] = await as(n, "insert into public.replies(post_id,body) values($1,'Archived discussion') returning id", [old.id]);
    await db.query("update public.replies set created_at=now()-interval '20 days' where id=$1", [reply.id]);
  }
  for (let i = 0; i < 4; i++) await as(2, "insert into public.replies(post_id,body) values($1,'Current discussion')", [recent.id]);
  const [reaction] = await as(2, 'insert into public.reactions(post_id) values($1) returning first_reacted_at', [recent.id]);
  await as(2, 'delete from public.reactions where post_id=$1 and author_id=$2', [recent.id, id(2)]);
  const [reactedAgain] = await as(2, 'insert into public.reactions(post_id) values($1) returning first_reacted_at', [recent.id]);
  assert.deepEqual(reactedAgain, reaction);
  assert.deepEqual(await feed(9, 'latest'), [recent.id, old.id]);
  assert.deepEqual(await feed(9, 'popular'), [old.id, recent.id]);
  assert.deepEqual(await feed(9, 'trending'), [recent.id]);
  assert.deepEqual(await feed(9, 'latest', room), []);
});

test('threaded comments preserve privacy, notifications, and surviving descendants', async () => {
  const thread = (n, target, parent = null, newest = false) => rpc(n,
    'select public.post_thread($1,$2,$3) as value', [target, parent, newest]);
  const [publicPost] = await as(2, "insert into public.posts(room_id,body) values('life-abroad','Thread test') returning id");
  const [parent] = await as(9, "insert into public.replies(post_id,body) values($1,'Parent') returning id", [publicPost.id]);
  const [child] = await as(5, "insert into public.replies(post_id,parent_reply_id,body) values($1,$2,'Child') returning id", [publicPost.id, parent.id]);
  assert.deepEqual((await thread(2, publicPost.id)).map(item => [item.id, item.has_children]), [[parent.id, true]]);
  assert.deepEqual((await thread(2, publicPost.id, parent.id, true)).map(item => item.id), [child.id]);
  assert.deepEqual(await thread(9, post.id), []);
  await assert.rejects(() => as(2, "insert into public.replies(post_id,parent_reply_id,body) values($1,$2,'Cross post')", [post.id, parent.id]), denied);
  assert.deepEqual(await as(9, "update public.replies set body='Other author' where id=$1 returning id", [child.id]), []);
  const [edited] = await as(5, "update public.replies set body='Edited reply' where id=$1 returning edited_at", [child.id]);
  assert.ok(edited.edited_at);
  const notices = await db.query("select recipient_id from public.notifications where reply_id=$1 and kind='reply' order by recipient_id", [child.id]);
  assert.deepEqual(notices.rows.map(item => item.recipient_id), [id(2), id(9)]);
  await db.query('update public.replies set moderated=true where id=$1', [parent.id]);
  assert.deepEqual(await thread(2, publicPost.id, parent.id), []);
  assert.deepEqual((await thread(2, publicPost.id)).map(item => item.id), [child.id]);
  await db.query('update public.replies set moderated=false where id=$1', [parent.id]);
  await as(9, 'delete from public.replies where id=$1', [parent.id]);
  assert.deepEqual((await thread(2, publicPost.id)).map(item => item.id), [child.id]);
});

test('image staging and publishing are isolated from unauthorized users and deletion preserves evidence', async () => {
  const publish = (n, nonce, target, images) => rpc(n,
    "select public.publish_post($1,$2,'A photo','Attachments test',$3) as value", [nonce, target, images]);
  const image = await stageImage(2);
  const nonce = id(100);
  await assert.rejects(() => as(2, 'select public.post_image_reserve($1)', [id(2)]), denied);
  await assert.rejects(() => as(2, 'select public.post_image_sweep()'), denied);
  await assert.rejects(() => publish(9, nonce, room, []), denied);
  await assert.rejects(() => publish(9, nonce, 'general', [image]), { code: 'P0002' });
  await assert.rejects(() => publish(2, nonce, room, [image, image]), { code: 'P0002' });
  await assert.rejects(() => publish(2, nonce, room, Array(5).fill(image)), { code: '22023' });
  assert.deepEqual(await as(2, 'select id from public.post_images where id=$1', [image]), []);
  const item = await publish(2, nonce, room, [image]);
  assert.deepEqual(await publish(2, nonce, 'general', []), item);
  assert.deepEqual(await as(2, 'select id from public.post_images where id=$1', [image]), [{ id: image }]);
  assert.deepEqual(await as(9, 'select id from public.post_images where id=$1', [image]), []);
  assert.deepEqual(await as(3, 'select id from public.post_images where id=$1', [image]), []);
  const mediaPath = `${image}.jpg`;
  await db.query("insert into storage.objects(bucket_id,name) values('post-images',$1)", [mediaPath]);
  assert.deepEqual(await as(2, "select name from storage.objects where bucket_id='post-images'"), []);
  await assert.rejects(() => as(2, "insert into storage.objects(bucket_id,name) values('post-images','unverified.jpg')"), denied);
  await as(4, "insert into public.reports(target_kind,target_id,reason) values('post',$1,'Photo evidence fixture')", [item.id]);
  await as(2, 'delete from public.posts where id=$1', [item.id]);
  assert.deepEqual(await as(2, 'select id from public.post_images where id=$1', [image]), []);
  assert.deepEqual(await publish(2, nonce, room, [image]), item, 'a successful request never resurrects a deleted post');
  const disposable = await stageImage(2);
  await db.query("update public.post_images set created_at=now()-interval '2 days' where id in ($1,$2)", [image, disposable]);
  const { rows: [{ value: cleanup }] } = await db.query('select public.post_image_sweep() as value');
  assert.ok(cleanup.includes(disposable));
  assert.ok(!cleanup.includes(image));
  await assert.rejects(() => publish(2, id(101), room, [disposable]), { code: 'P0002' });
});

test('image-only and nested replies publish atomically, and edits preserve selected images', async () => {
  const firstImage = await stageImage(6);
  const secondImage = await stageImage(6, false);
  const foreignImage = await stageImage(9);
  const [parent] = await as(4, "insert into public.replies(post_id,body) values($1,'Parent text') returning id", [post.id]);
  const options = { parent: parent.id, request: id(150) };
  await assert.rejects(() => as(6, "insert into public.replies(post_id,body) values($1,'  ')", [post.id]), { code: '23514' });
  await assert.rejects(() => saveReply(6, post.id, '', [firstImage, secondImage], options), { code: 'P0002' });
  await assert.rejects(() => saveReply(6, post.id, 'Text', [foreignImage], options), { code: 'P0002' });
  await assert.rejects(() => saveReply(6, post.id, 'Text', [firstImage, firstImage], options), { code: 'P0002' });
  await assert.rejects(() => saveReply(6, post.id, 'Text', Array(4).fill(firstImage), options), { code: '22023' });
  assert.deepEqual(await visibleImage(6, firstImage), []);
  await db.query('update public.post_images set ready_at=now() where id=$1', [secondImage]);
  const reply = await saveReply(6, post.id, '', [firstImage, secondImage], options);
  assert.equal(await saveReply(6, post.id, '', [firstImage, secondImage], options), reply);
  const thread = () => rpc(2, 'select public.post_thread_with_badges($1,$2) as value', [post.id, parent.id]);
  const [item] = await thread();
  assert.equal(item.body, '');
  assert.deepEqual(item.reply_images.map(image => image.id), [firstImage, secondImage]);
  assert.deepEqual(await visibleImage(2, firstImage), [{ id: firstImage }]);
  assert.deepEqual(await visibleImage(9, firstImage), []);
  await assert.rejects(() => visibleImage(null, firstImage, 'anon'), denied);
  await assert.rejects(() => saveReply(2, post.id, 'Another author', [firstImage], { reply }), denied);

  const edit = { reply, edited: item.edited_at };
  await saveReply(6, post.id, 'Now with text', [firstImage, secondImage], edit);
  assert.equal(await saveReply(6, post.id, 'Now with text', [firstImage, secondImage], edit), reply);
  await assert.rejects(() => saveReply(6, post.id, 'Stale edit', [firstImage], edit), stale);
  const [edited] = await thread();
  assert.equal(edited.reply_images.length, 2);
  await saveReply(6, post.id, '', [secondImage], { reply, edited: edited.edited_at });
  assert.deepEqual(await visibleImage(2, firstImage), []);
  assert.deepEqual((await thread())[0].reply_images, [{ id: secondImage, position: 1 }]);
  await as(6, 'delete from public.replies where id=$1', [reply]);
  assert.equal(await saveReply(6, post.id, '', [firstImage, secondImage], options), reply);
  assert.deepEqual(await thread(), []);
  await as(4, 'delete from public.replies where id=$1', [parent.id]);
});

test('reply images honor blocking and moderation, and only authorized moderators can read saved evidence', async () => {
  const captured = await stageImage(5);
  const laterImage = await stageImage(5);
  const reply = await saveReply(5, post.id, '', [captured], { request: id(151) });
  await as(4, 'select public.dm_set_block($1,true)', [id(5)]);
  assert.deepEqual(await visibleImage(4, captured), []);
  await as(4, 'select public.dm_set_block($1,false)', [id(5)]);
  await assert.rejects(() => as(9, "insert into public.reports(target_kind,target_id,reason) values('reply',$1,'Cannot read this reply')", [reply]), denied);
  await as(6, "insert into public.reports(target_kind,target_id,reason) values('reply',$1,'Review the attachment')", [reply]);
  const caseItem = (await rpc(4, 'select public.campus_reports($1,0) as value', [room])).find(item => item.reason === 'Review the attachment');
  assert.ok(caseItem);
  const evidence = n => rpc(n, 'select public.reply_report_images($1) as value', [caseItem.id]);
  await assert.rejects(() => evidence(6), denied);
  await assert.rejects(() => evidence(9), denied);
  assert.deepEqual(await evidence(4), [{ id: captured, position: 1 }]);
  await saveReply(5, post.id, 'Revised reply', [laterImage], { reply });
  await as(4, "select public.trust_review_report($1,$2,'hide','Reviewed the attachment evidence')", [caseItem.id, caseItem.version]);
  assert.deepEqual(await visibleImage(6, laterImage), []);
  assert.deepEqual(await evidence(1), [{ id: captured, position: 1 }]);
  await as(4, "select public.trust_review_report($1,$2,'restore','Restored after review')", [caseItem.id, caseItem.version + 1]);
  await as(5, 'delete from public.replies where id=$1', [reply]);
  assert.deepEqual(await visibleImage(6, laterImage), []);
  assert.deepEqual(await evidence(1), [{ id: captured, position: 1 }]);
  await db.query("update public.post_images set created_at=now()-interval '2 days' where id in ($1,$2)", [captured, laterImage]);
  const { rows: [{ value: cleanup }] } = await db.query('select public.post_image_sweep() as value');
  assert.ok(cleanup.includes(laterImage));
  assert.ok(!cleanup.includes(captured));
});

test('one feed request returns only visible cards and keeps Latest pages stable across inserts', async () => {
  const exact = (n, target, pid) => rpc(n,
    "select public.post_feed_page(filter_room => $1,target_post => $2) as value", [target, pid]);
  const [campusCard] = await exact(2, room, post.id);
  assert.equal(campusCard.body, 'Private discussion @campus_member_9');
  assert.equal(campusCard.replyCount, 1);
  assert.equal(campusCard.profile.username, 'campus_member_2');
  assert.equal(campusCard.profile.avatar_path, null);
  assert.ok(!('school' in campusCard.profile));
  assert.deepEqual(await exact(2, null, post.id), [], 'public exact links cannot cross into Campus');
  assert.deepEqual(await exact(9, room, post.id), []);
  await assert.rejects(() => as(null, 'select public.post_feed_page()', [], 'anon'), denied);

  await db.query(`insert into public.posts (room_id,author_id,body,created_at)
    select 'university-careers',$1,'Local pagination fixture',now() - make_interval(secs => n)
    from generate_series(1,35) n`, [id(2)]);
  const first = await rpc(9, "select public.post_feed_page('university-careers') as value");
  assert.equal(first.length, 31);
  const last = first[29];
  await as(9, "insert into public.posts(room_id,body) values('university-careers','Newer concurrent topic')");
  const next = await rpc(9, "select public.post_feed_page('university-careers', before_at => $1, before_post => $2) as value",
    [last.created_at, last.id]);
  assert.equal(next.length, 5);
  assert.equal(next[0].id, first[30].id);
  assert.equal(new Set([...first.slice(0, 30), ...next].map(item => item.id)).size, 35);
});

test('community polls are atomic posts with private ballots, movable votes, and server-enforced deadlines', async () => {
  const publish = (n, target, requestId, options = ['Library', 'Online']) => rpc(n,
    "select public.publish_poll($1,$2,null,'Where should we study?',null,$3,24) as value", [requestId, target, options]);
  const poll = (n, target) => rpc(n, 'select public.post_poll_state($1) as value', [target]);
  const cast = (n, target, option) => rpc(n, 'select public.vote_on_post_poll($1,$2) as value', [target, option]);
  await assert.rejects(() => publish(6, 'general', id(71), ['Same', 'same']), { code: '22023' });
  assert.equal((await as(6, "select id from public.posts where body='Where should we study?'")).length, 0);
  const post = await publish(6, 'general', id(72));
  assert.deepEqual(await publish(6, 'general', id(72)), post);
  await as(6, 'select public.dm_set_block($1,true)', [id(9)]);
  assert.equal(await poll(9, post.id), null);
  await assert.rejects(() => cast(9, post.id, 1), denied);
  await as(6, 'select public.dm_set_block($1,false)', [id(9)]);
  const start = await poll(7, post.id);
  assert.deepEqual(start.options, ['Library', 'Online']);
  assert.equal(start.counts, null);
  assert.equal(start.choice, null);
  await assert.rejects(() => cast(7, post.id, 3), denied);
  await assert.rejects(() => as(7,
    'insert into public.post_poll_votes(post_id,voter_id,choice) values($1,$2,1)', [post.id, id(8)]), denied);
  assert.deepEqual((await cast(7, post.id, 1)).counts, [1, 0]);
  assert.deepEqual((await cast(8, post.id, 2)).counts, [1, 1]);
  assert.deepEqual((await cast(7, post.id, 2)).counts, [0, 2]);
  assert.deepEqual((await cast(7, post.id, 2)).counts, [0, 2]);
  assert.deepEqual(await as(6, 'select voter_id from public.post_poll_votes where post_id=$1', [post.id]), []);
  assert.equal((await poll(6, post.id)).counts, null);
  const feed = await rpc(7, "select public.post_feed_with_badges('general','recent','latest',null,0,$1) as value", [post.id]);
  assert.equal(feed[0].poll.choice, 2);
  assert.deepEqual(feed[0].poll.counts, [0, 2]);
  await db.query("update public.post_polls set closes_at=now()-interval '1 second' where post_id=$1", [post.id]);
  assert.deepEqual((await poll(6, post.id)).counts, [0, 2]);
  await assert.rejects(() => cast(7, post.id, 1), denied);
  await assert.rejects(() => cast(9, post.id, 1), denied);
  await assert.rejects(() => as(null, 'select public.post_poll_state($1)', [post.id], 'anon'), denied);
  await db.query('update public.posts set moderated=true where id=$1', [post.id]);
  assert.equal(await poll(7, post.id), null);
  assert.deepEqual(await as(7, 'select counts from public.post_poll_totals where post_id=$1', [post.id]), []);
});

test('polls inherit Campus membership, blocking and moderation boundaries', async () => {
  await request(7, room);
  const queue = await rpc(1, 'select public.campus_applications($1,0) as value', [room]);
  if (queue.some(item => item.user_id === id(7))) {
    await reviewAccess(1, 7, queue.find(item => item.user_id === id(7)).version, 'approve');
  }
  await join(7, room);
  const publish = n => rpc(n, "select public.publish_poll($1,$2,null,'Campus times?',null,array['Morning','Evening'],1) as value",
    [id(73), room]);
  const post = await publish(7);
  const details = n => rpc(n, 'select public.post_poll_state($1) as value', [post.id]);
  await assert.rejects(() => publish(9), denied);
  assert.equal(await details(9), null);
  await assert.rejects(() => as(9, 'select public.vote_on_post_poll($1,1)', [post.id]), denied);
  assert.ok(await details(7));
  await as(7, 'delete from public.room_memberships where room_id=$1', [room]);
  assert.equal(await details(7), null);
  await assert.rejects(() => as(7, 'select public.vote_on_post_poll($1,1)', [post.id]), denied);
});

test('study groups provide searchable metadata and gate private discussions, votes, media, and notices', async () => {
  const create = (n, name, privateGroup) => rpc(n,
    `select public.study_group_create($1, 'Students sharing revision resources and comparing approaches.', array['IB','Physics'], $2) as value`, [name, privateGroup]);
  const groups = (n, group, search = '', own = false) => rpc(n, 'select public.study_group_directory($1,$2,$3,0) as value', [group, search, own]);
  const change = (n, group, join) => as(n, 'select public.study_group_membership($1,$2)', [group, join]);
  const requests = (n, group) => rpc(n, 'select public.study_group_requests($1,0) as value', [group]);
  const moderate = (n, group, target, action) => as(n, 'select public.study_group_moderate_post($1,$2,$3)', [group, target, action]);
  const publicId = await create(6, 'Physics study partners', false);
  const privateId = await create(6, 'Physics assignment study group', true);
  assert.equal((await groups(9, null, 'physics')).length, 2);
  assert.deepEqual(await groups(9, null, 'physics', true), []);
  const [detail] = await groups(9, privateId);
  assert.deepEqual(Object.keys(detail).sort(), ['approval_required','can_discuss','can_manage','description','id','membership','name','room_id','tags']);
  assert.equal(detail.can_discuss, false);
  assert.equal(detail.membership, null);
  const targetRoom = detail.room_id;
  await assert.rejects(() => as(9, 'select * from interoom_private.study_group_members'), denied);
  await assert.rejects(() => as(9, 'insert into public.room_memberships(room_id) values($1)', [targetRoom]), denied);
  await assert.rejects(() => as(9, "insert into public.posts(room_id,body) values($1,'Unapproved')", [targetRoom]), denied);
  await assert.rejects(() => requests(9, privateId), denied);
  await change(9, publicId, true);
  assert.equal((await groups(9, publicId))[0].can_discuss, true);
  await change(9, publicId, false);
  assert.equal((await groups(9, publicId))[0].can_discuss, false);
  await change(9, privateId, true);
  assert.equal((await groups(9, privateId))[0].membership, 'pending');
  assert.equal((await groups(8, privateId))[0].membership, null);
  const request = (await requests(6, privateId))[0];
  const review = n => as(n, 'select public.study_group_review($1,$2,$3,true)', [privateId, id(9), request.requested_at]);
  await assert.rejects(() => review(8), denied);
  assert.ok((await rpc(6, 'select public.notice_inbox(0) as value')).items.some(n => n.kind === 'study_request' && n.room_id === targetRoom));
  await review(6);
  assert.equal((await groups(9, privateId))[0].can_discuss, true);
  assert.ok((await rpc(9, 'select public.notice_inbox(0) as value')).items.some(n => n.kind === 'study_approved' && n.room_id === targetRoom));
  await assert.rejects(() => as(9, "insert into public.messages(room_id,body) values($1,'No chat')", [targetRoom]), denied);

  const firstPost = await rpc(6, "select public.publish_poll($1,$2,null,'Review session?',null,array['Newtonian','Quantum'],24) as value", [id(80), targetRoom]);
  const [{ image }] = (await db.query('select public.post_image_reserve($1) as image', [id(6)])).rows;
  await db.query('update public.post_images set ready_at=now() where id=$1', [image]);
  const nextPost = await rpc(6, "select public.publish_post($1,$2,'Resources','Review the shared course notes',$3) as value", [id(81), targetRoom, [image]]);
  assert.deepEqual(await as(8, 'select id from public.post_images where id=$1', [image]), []);
  assert.deepEqual(await as(9, 'select id from public.post_images where id=$1', [image]), [{ id: image }]);
  const replyImage = await stageImage(9);
  await assert.rejects(() => saveReply(8, firstPost.id, '', [replyImage], { request: id(152) }), denied);
  await saveReply(9, firstPost.id, 'Attached resources', [replyImage], { request: id(152) });
  assert.deepEqual(await visibleImage(6, replyImage), [{ id: replyImage }]);
  assert.deepEqual(await visibleImage(8, replyImage), []);
  await as(9, "insert into public.replies(post_id,body) values($1,'Thanks for sharing @campus_member_8')", [firstPost.id]);
  assert.ok((await rpc(6, 'select public.notice_inbox(0) as value')).items.some(n => n.kind === 'reply' && n.post_id === firstPost.id));
  assert.ok(!(await rpc(8, 'select public.notice_inbox(0) as value')).items.some(n => n.room_id === targetRoom));
  assert.deepEqual(await as(8, 'select id from public.posts where room_id=$1', [targetRoom]), []);
  assert.deepEqual(await as(8, 'select id from public.replies where post_id=$1', [firstPost.id]), []);
  assert.equal(await rpc(8, 'select public.post_poll_state($1) as value', [firstPost.id]), null);
  assert.ok(await rpc(9, 'select public.post_poll_state($1) as value', [firstPost.id]));
  assert.deepEqual(await rpc(9, "select public.post_feed_with_badges(null,'recent','latest',null,0,$1) as value", [firstPost.id]), []);
  await assert.rejects(() => moderate(9, privateId, firstPost.id, 'pin'), denied);
  await moderate(6, privateId, firstPost.id, 'pin');
  const feed = await rpc(9, "select public.post_feed_with_badges($1,'recent','latest') as value", [targetRoom]);
  assert.deepEqual(feed.map(p => p.id), [firstPost.id, nextPost.id]);

  await as(9, "insert into public.reports(target_kind,target_id,reason) values ('post',$1,'Concern about a poll answer')", [firstPost.id]);
  const reports = () => rpc(1, "select public.trust_admin_queue('report','all') as value");
  assert.ok((await reports()).items.find(r => r.target_id === firstPost.id).body_snapshot.includes('Quantum'));
  await as(8, "insert into public.reports(target_kind,target_id,reason) values ('study_group',$1,'Concern about this group')", [privateId]);
  const groupReport = (await reports()).items.find(r => r.target_id === privateId);
  assert.equal(groupReport.content_available, true);
  await as(1, "select public.trust_review_report($1,$2,'hide','Valid moderation reason')", [groupReport.id, groupReport.version]);
  assert.deepEqual(await groups(8, privateId), []);
  assert.deepEqual(await as(9, 'select id from public.posts where room_id=$1', [targetRoom]), []);
  await as(1, "select public.trust_review_report($1,$2,'restore','Content reviewed again')", [groupReport.id, groupReport.version + 1]);

  await as(6, 'select public.dm_set_block($1,true)', [id(9)]);
  assert.equal((await groups(9, privateId))[0].can_discuss, false);
  assert.deepEqual(await as(9, 'select id from public.posts where room_id=$1', [targetRoom]), []);
  assert.ok(!(await rpc(9, 'select public.notice_inbox(0) as value')).items.some(n => n.room_id === targetRoom));
  await as(6, 'select public.dm_set_block($1,false)', [id(9)]);
  await moderate(6, privateId, nextPost.id, 'hide');
  assert.deepEqual(await as(9, 'select id from public.posts where id=$1', [nextPost.id]), []);
  await change(9, privateId, false);
  assert.deepEqual(await visibleImage(9, replyImage), []);
  assert.equal((await groups(9, privateId))[0].can_discuss, false);
  assert.ok(!(await rpc(9, 'select public.notice_inbox(0) as value')).items.some(n => n.room_id === targetRoom));
  await change(6, privateId, false);
  assert.deepEqual(await groups(8, privateId), []);
  assert.equal((await db.query('select count(*)::int as total from public.posts where room_id=$1', [targetRoom])).rows[0].total, 2);
});

test('in-app mutes apply to new events without removing old alerts or underlying messages', async () => {
  const mute = (n, kind, enabled = false) => as(n, 'select public.set_notification_preference($1,$2)', [kind, enabled]);
  const preferences = n => rpc(n, 'select public.notification_preferences() as value');
  const notices = async reply => (await db.query('select recipient_id, kind from public.notifications where reply_id=$1 order by recipient_id', [reply])).rows;
  const [discussion] = await as(7, "insert into public.posts(room_id,body) values('general','Notification preferences') returning id");
  const addReply = (n, body, nonce, parent) => saveReply(n, discussion.id, body, [], { request: id(nonce), parent });
  assert.deepEqual(await preferences(7), []);
  await assert.rejects(() => as(null, 'select public.notification_preferences()', [], 'anon'), denied);
  await assert.rejects(() => preferences(null), denied);
  await assert.rejects(() => as(7, 'select * from interoom_private.notification_mutes'), denied);
  await assert.rejects(() => mute(7, 'account_security'), { code: '22P02' });
  const parent = await addReply(8, 'A visible first reply', 156);
  assert.deepEqual(await notices(parent), [{ recipient_id: id(7), kind: 'reply' }]);
  await mute(7, 'post_reply');
  assert.deepEqual(await preferences(7), ['post_reply']);
  assert.deepEqual(await preferences(8), []);
  assert.deepEqual(await notices(await addReply(8, 'Muted top-level reply', 157)), []);
  assert.deepEqual(await notices(await addReply(8, 'Hello @campus_member_7', 158)), [{ recipient_id: id(7), kind: 'mention' }]);
  assert.deepEqual(await notices(parent), [{ recipient_id: id(7), kind: 'reply' }]);
  const nested = await addReply(9, 'Direct reply to a comment', 159, parent);
  assert.deepEqual(await notices(nested), [{ recipient_id: id(8), kind: 'reply' }]);
  await mute(8, 'comment_reply');
  assert.deepEqual(await notices(await addReply(9, 'Muted comment reply', 160, parent)), []);
  await mute(7, 'mention');
  assert.deepEqual(await notices(await addReply(8, 'Muted mention @campus_member_7', 161)), []);
  await mute(7, 'post_reply', true);
  assert.deepEqual(await notices(await addReply(8, 'New replies restored', 162)), [{ recipient_id: id(7), kind: 'reply' }]);

  const dm = await rpc(7, 'select public.dm_start_conversation($1) as value', [id(9)]);
  await as(7, 'select public.dm_send_message($1,$2,$3)', [dm, 'First private fixture', id(163)]);
  const dmNotice = async () => (await db.query('select version,read_at,message_sequence from public.notifications where conversation_id=$1', [dm])).rows[0];
  const before = await dmNotice();
  assert.equal(before.read_at, null);
  await mute(9, 'dm');
  await as(7, 'select public.dm_send_message($1,$2,$3)', [dm, 'Muted alert but delivered text', id(164)]);
  assert.deepEqual(await dmNotice(), before);
  const messages = await as(9, 'select body from public.dm_get_messages($1,null)', [dm]);
  assert.ok(messages.some(message => message.body === 'Muted alert but delivered text'));
  await mute(9, 'dm', true);
  await as(7, 'select public.dm_send_message($1,$2,$3)', [dm, 'New alerts restored', id(165)]);
  assert.equal(Number((await dmNotice()).version), Number(before.version) + 1);
});

test('settings reuse member privacy and unblock only the current member’s relationships', async () => {
  const detail = async n => (await as(n, 'select discoverable,show_optional_details,allow_requests,match_rooms,bio from public.member_details'))[0];
  await as(8, "select public.edit_profile_content('Existing bio','Chess','English','Math','Exchange')");
  assert.deepEqual(await detail(8), { discoverable: true, show_optional_details: true, allow_requests: true, match_rooms: false, bio: 'Existing bio' });
  await as(8, 'select public.set_profile_privacy(false,false,false,true)');
  assert.deepEqual(await detail(8), { discoverable: false, show_optional_details: false, allow_requests: false, match_rooms: true, bio: 'Existing bio' });
  await as(8, "select public.edit_profile_content('Updated bio','Robotics','English','Math','Exchange')");
  assert.deepEqual(await detail(8), { discoverable: false, show_optional_details: false, allow_requests: false, match_rooms: true, bio: 'Updated bio' });
  assert.deepEqual((await rpc(9, "select public.social_directory('campus_member_8','discover',0) as value")).items, []);
  assert.deepEqual(await rpc(9, 'select public.dm_search_members($1) as value', ['campus_member_8']), []);
  await assert.rejects(() => as(null, 'select public.set_profile_privacy(false,false,false,false)', [], 'anon'), denied);
  await assert.rejects(() => as(8, 'select public.set_campus_sharing($1,true)', [second]), stale);
  await as(8, 'select public.set_campus_sharing($1,true)', [first]);
  assert.equal((await rpc(8, 'select public.registration_status() as value')).institution.share_campus, true);
  await as(8, 'select public.set_campus_sharing($1,false)', [first]);

  await as(8, 'select public.dm_set_block($1,true)', [id(7)]);
  const blocked = n => rpc(n, 'select public.list_blocked_members(0) as value');
  assert.deepEqual(await blocked(8), [{ id: id(7), name: 'Local student 7' }]);
  assert.deepEqual(await blocked(7), []);
  await assert.rejects(() => as(null, 'select public.list_blocked_members(0)', [], 'anon'), denied);
  await as(7, 'select public.dm_set_block($1,false)', [id(8)]);
  assert.equal((await blocked(8)).length, 1);
  await as(8, 'select public.dm_set_block($1,false)', [id(7)]);
  assert.deepEqual(await blocked(8), []);
});

test('study group notification mutes preserve membership and discussion activity', async () => {
  const group = await rpc(6, `select public.study_group_create('Biology study', 'Practice questions and share notes after class.', array['Biology'], true) as value`);
  const groupRoom = `campus-study-${group}`;
  const mute = (n, key) => as(n, 'select public.set_notification_preference($1,false)', [key]);
  const notices = async kind => (await db.query('select id from public.notifications where kind=$1 and study_group_room_id=$2', [kind, groupRoom])).rows;
  await mute(6, 'study_request');
  await as(9, 'select public.study_group_membership($1,true)', [group]);
  assert.deepEqual(await notices('study_request'), []);
  const [request] = await rpc(6, 'select public.study_group_requests($1,0) as value', [group]);
  assert.equal(request.member_id, id(9));
  await mute(9, 'study_approved');
  await as(6, 'select public.study_group_review($1,$2,$3,true)', [group, id(9), request.requested_at]);
  assert.deepEqual(await notices('study_approved'), []);
  const preview = n => rpc(9, 'select public.member_mini_profile($1) as value', [id(n)]);
  const beforeAuthor = await preview(6), beforePeer = await preview(9);
  const [discussion] = await as(6, "insert into public.posts(room_id,body) values($1,'Private study notes') returning id", [groupRoom]);
  await mute(6, 'study_discussion');
  const reply = await saveReply(9, discussion.id, 'Group reply without a bell alert', [], { request: id(166) });
  assert.deepEqual(await notices('reply'), []);
  await as(9, 'insert into public.reactions(post_id) values($1)', [discussion.id]);
  assert.deepEqual(await preview(6), beforeAuthor);
  assert.deepEqual(await preview(9), beforePeer);
  assert.deepEqual(await as(6, 'select id from public.replies where id=$1', [reply]), [{ id: reply }]);
});
