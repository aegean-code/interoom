import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { storageFixture } from './helpers/storage.js';
import { createTrustApi, schoolWebsite, trustError } from '../src/trust-api.js';

const db = new PGlite();
const id = n => `60000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function as(n, sql, args = []) {
  await db.exec('begin;set local role authenticated');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[n ? id(n) : '']);
    const result = await db.query(sql,args); await db.exec('commit'); return result.rows;
  } catch(e) { await db.exec('rollback'); throw e; }
}
const rpc = async (n, sql, args = []) => (await as(n,sql,args))[0]?.value;
const status = n => rpc(n,'select public.student_verification_status() as value');
const request = (n, explanation = 'My school-issued email can be independently checked.', website = 'https://school.example.invalid') => rpc(n,'select public.student_request_verification($1,$2) as value',[website,explanation]);
const cancel = (n, rid, version = 1) => rpc(n,'select public.student_cancel_verification($1,$2) as value',[rid,version]);
const review = (n, rid, decision = 'approve', version = 1) => rpc(n,'select public.student_review_verification($1,$2,$3,$4) as value',[rid,version,decision,'Local test review, not a real verification.']);
const queue = (n, kind = 'verification', filter = 'pending', page = 0) => rpc(n,'select public.trust_admin_queue($1,$2,$3) as value',[kind,filter,page]);
const moderate = (cid, decision, version = 1, actor = 1) => rpc(actor,'select public.trust_review_report($1,$2,$3,$4) as value',[cid,version,decision,'Local test decision only.']);
const denies = fn => assert.rejects(fn,e=>e.code==='42501');
const stale = fn => assert.rejects(fn,e=>e.code==='40001');
const invalid = fn => assert.rejects(fn,e=>e.code==='22023');
const insert = async (n, table, body = 'Local fixture content', parent = null) => (await as(n,`insert into public.${table}(${table==='replies'?'post_id':'room_id'},body) values($1,$2) returning id`,[parent || 'general',body]))[0].id;
async function report(n, kind, target) {
  await as(n,'insert into public.reports(target_kind,target_id,reason) values($1,$2,$3)',[kind,target,'Please review this local fixture.']);
  return (await db.query('select id from interoom_private.moderation_cases where reporter_id=$1 and target_id=$2',[id(n),target])).rows[0].id;
}
let legacyReport;
before(async () => {
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to anon,authenticated;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),deleted_at timestamptz,is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;create publication supabase_realtime;`);
  await db.exec(storageFixture);
  const dir = new URL('../supabase/migrations/',import.meta.url), files = (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
  const trustMigration = files.findIndex(file=>file.includes('student_verification_moderation'));
  const registration = files.findIndex(file=>file.includes('required_registration'));
  for (const file of files.slice(0,trustMigration)) await db.exec(await readFile(new URL(file,dir),'utf8'));
  for(let n=1;n<=55;n++) {
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3=55 then null else now() end)',[id(n),`trust${n}@example.invalid`,n]);
    if(n!==54) await db.query('insert into public.profiles(id,name,school) values($1,$2,$3)',[id(n),`Test student ${n}`,'Local School']);
  }
  await db.query('insert into interoom_private.admins(user_id) values($1),($2)',[id(1),id(2)]);
  const legacy = await insert(3,'posts','Pre-existing reported post');
  await as(4,'insert into public.reports(target_kind,target_id,reason) values($1,$2,$3)',['post',legacy,'Existing report']);
  legacyReport = (await db.query('select id from public.reports where target_id=$1',[legacy])).rows[0].id;
  for(const file of files.slice(trustMigration,registration)) await db.exec(await readFile(new URL(file,dir),'utf8'));
  await addSchoolMember(56,'students.example.invalid');
  await addSchoolMember(57,'sub.students.example.invalid');
  await addSchoolMember(58,'students.example.invalid.example.invalid');
  await addSchoolMember(59,'students.example.invalid',{school:'Other School'});
  await addSchoolMember(60,'students.example.invalid',{confirmed:false});
  await addSchoolMember(61,'eligibility.example.invalid');
  for(const file of files.slice(registration)) await db.exec(await readFile(new URL(file,dir),'utf8'));
});
after(()=>db.close());

test('verification requires confirmed members and all private data and admin actions are guarded',async()=>{
  for(const n of [null,54,55]) { await denies(()=>status(n));await denies(()=>request(n)); }
  await denies(()=>queue(3)); await denies(()=>queue(3,'report'));
  for(const table of ['verification_requests','moderation_cases','trust_review_events']) await denies(()=>as(3,`select * from interoom_private.${table}`));
  await denies(()=>as(1,'select interoom_private.trust_require_admin()'));
  await denies(()=>as(3,"insert into public.student_verifications(user_id,school) values($1,'Forged')",[id(3)]));
  await denies(()=>as(1,"update public.student_verifications set school='Forged'"));
  await denies(()=>as(1,'delete from interoom_private.trust_review_events'));
  await db.exec('begin;set local role anon');
  await assert.rejects(()=>db.query('select public.student_verification_status()'),e=>e.code==='42501'); await db.exec('rollback');
});

test('requests are private, validate evidence, cannot be duplicated or cancelled by another member',async()=>{
  for(const [explanation,website] of [['short',''],['x'.repeat(1001),''],['valid explanation here for a review','javascript:alert(1)'],['valid explanation here for a review','https://a b.invalid']]) await invalid(()=>request(5,explanation,website));
  const rid=await request(5); await invalid(()=>request(5));
  assert.equal((await status(6)).request,null);
  await stale(()=>cancel(6,rid)); await stale(()=>cancel(5,rid,2));
  assert.equal((await status(5)).request.id,rid);
  assert.equal((await status(5)).request.reviewer_id,undefined);
  await cancel(5,rid);assert.equal((await status(5)).request.status,'cancelled');
});

test('only another admin can approve and badges propagate without exposing review data',async()=>{
  const rid=await request(7);
  await denies(()=>review(7,rid));await stale(()=>review(1,rid,'approve',2));
  await review(1,rid);
  const own=await status(7); assert.equal(own.badge.school,'Local School');assert.equal(own.request.status,'approved');
  const publicBadge=(await as(8,'select user_id from public.student_verifications where user_id=$1',[id(7)]))[0];
  assert.deepEqual(publicBadge, { user_id: id(7) });
  await denies(() => as(8, 'select school from public.student_verifications where user_id=$1', [id(7)]));
  const directory=await rpc(8,'select public.social_directory($1) as value',['Test student 7']);
  assert.equal(directory.items[0].verified_school,'verified');
  assert.ok(!JSON.stringify(directory).includes('Local test review'));
  await invalid(()=>review(1,rid,'reject',2));await invalid(()=>request(7));
  const adminRequest=await request(1);await denies(()=>review(1,adminRequest));await review(2,adminRequest);
});

test('school edits invalidate pending requests and badges; whitespace-only edits preserve a badge',async()=>{
  await as(7,"update public.profiles set school=' Local School ' where id=$1",[id(7)]);
  assert.ok((await status(7)).badge);
  await as(7,"update public.profiles set school='New School' where id=$1",[id(7)]);
  const changed=await status(7);assert.equal(changed.badge,null);assert.equal(changed.request.status,'revoked');
  assert.match(changed.request.review_note,/school changed/);
  const pending=await request(9);await as(9,"update public.profiles set school='New School' where id=$1",[id(9)]);
  await stale(()=>review(1,pending));assert.equal((await status(9)).request.status,'cancelled');
});

test('review history records decline, approval and revocation; request quota survives cancellation',async()=>{
  const rejected=await request(10); await review(1,rejected,'reject');
  assert.equal((await status(10)).request.status,'rejected');
  const approved=await request(10);await review(1,approved);await review(1,approved,'revoke',2);
  assert.equal((await status(10)).badge,null);
  const record=(await queue(1,'verification','revoked')).items.find(x=>x.id===approved);
  assert.deepEqual(record.history.map(x=>x.action),['approve','revoke']);
  for(let i=0;i<3;i++) await cancel(11,await request(11));
  await assert.rejects(()=>request(11),e=>e.code==='P0001');
  await invalid(()=>queue(1,'verification','bad-status'));await invalid(()=>queue(1,'report','pending',-1));
});

test('existing reports are imported without changing their original content',async()=>{
  const item=(await queue(1,'report')).items.find(x=>x.id===legacyReport);
  assert.equal(item.body_snapshot,'Pre-existing reported post');assert.equal(item.hidden,false);
});

test('hiding a post removes it, replies, reactions and unread activity; restoring retains original content',async()=>{
  const post=await insert(12,'posts','Reported post @someone');const reply=await insert(13,'replies','Existing reply',post);
  await as(13,'insert into public.reactions(post_id) values($1)',[post]);
  const cid=await report(14,'post',post);
  await denies(()=>moderate(cid,'hide',1,14));await stale(()=>moderate(cid,'hide',2));
  await moderate(cid,'hide');
  for(const [table,field,value] of [['posts','id',post],['replies','id',reply],['reactions','post_id',post]]) assert.equal((await as(12,`select * from public.${table} where ${field}=$1`,[value])).length,0);
  await denies(()=>insert(13,'replies','Cannot reply to hidden post',post));
  await denies(()=>as(15,'insert into public.reactions(post_id) values($1)',[post]));
  await denies(()=>as(12,'update public.posts set moderated=false where id=$1',[post]));
  assert.equal((await db.query('select body from public.posts where id=$1',[post])).rows[0].body,'Reported post @someone');
  assert.equal((await db.query('select active from public.room_activity where entry_id=$1',[post])).rows[0].active,false);
  assert.equal((await db.query('select count(*)::int as n from public.notifications where post_id=$1 and not unavailable',[post])).rows[0].n,0);
  await moderate(cid,'restore',2);
  assert.equal((await as(15,'select body from public.posts where id=$1',[post]))[0].body,'Reported post @someone');
  assert.equal((await as(15,'select * from public.replies where id=$1',[reply])).length,1);
  const item=(await queue(1,'report','resolved')).items.find(x=>x.id===cid);assert.equal(item.hidden,false);assert.deepEqual(item.history.map(x=>x.action),['hide','restore']);
});

test('reply and room chat hiding is reversible and reports retain snapshots after author deletion',async()=>{
  const post=await insert(16,'posts');
  for(const [table,kind,parent] of [['replies','reply',post],['messages','message',null]]) {
    const target=await insert(16,table,'Content preserved',parent),cid=await report(17,kind,target);
    await moderate(cid,'hide');assert.equal((await as(18,`select * from public.${table} where id=$1`,[target])).length,0);
    await moderate(cid,'restore',2);assert.equal((await as(18,`select body from public.${table} where id=$1`,[target]))[0].body,'Content preserved');
  }
  const target=await insert(16,'posts','Snapshot survives deletion'),cid=await report(18,'post',target);
  await as(16,'delete from public.posts where id=$1',[target]);await stale(()=>moderate(cid,'hide'));
  const item=(await queue(1,'report')).items.find(x=>x.id===cid);assert.equal(item.content_available,false);assert.equal(item.body_snapshot,'Snapshot survives deletion');
  await moderate(cid,'dismiss');
});

test('DM review exposes only reported snapshots, and cannot modify private messages',async()=>{
  const conversation=await rpc(19,'select public.dm_start_conversation($1) as value',[id(20)]);
  const first=await rpc(19,'select to_jsonb(public.dm_send_message($1,$2,$3)) as value',[conversation,'Reported DM fixture',id(1001)]);
  await rpc(19,'select public.dm_send_message($1,$2,$3) as value',[conversation,'Unreported private message',id(1002)]);
  await rpc(20,'select public.dm_report_message($1,$2) as value',[first.id,'Please review this DM fixture']);
  const cid=(await db.query('select id from interoom_private.dm_reports where message_id=$1',[first.id])).rows[0].id;
  const reports=await queue(1,'report');assert.ok(!JSON.stringify(reports).includes('Unreported private message'));
  assert.equal(reports.items.find(x=>x.id===cid).body_snapshot,'Reported DM fixture');
  assert.equal((await as(1,'select * from public.dm_messages where conversation_id=$1',[conversation])).length,0);
  await invalid(()=>moderate(cid,'hide'));await moderate(cid,'resolve');
  assert.equal((await db.query('select body from public.dm_messages where id=$1',[first.id])).rows[0].body,'Reported DM fixture');
  assert.equal((await db.query('select status from interoom_private.dm_reports where id=$1',[cid])).rows[0].status,'reviewed');
});

const schoolCriteria = 'Confirm current enrollment in the international student program.';
const schoolDomains = n => rpc(n,'select public.trust_school_email_domains(0) as value');
const saveSchoolDomain = (n, domain, {version = null, active = true, criteria = schoolCriteria} = {}) =>
  rpc(n,'select public.trust_save_school_email_domain($1,$2,$3,$4,$5) as value',[domain,'Local School',criteria,active,version]);
const requestWithSchoolEmail = n => rpc(n,'select public.student_request_school_email_verification($1) as value',[
  'I am currently enrolled in the international student program.',
]);
const approveSchoolEmail = (n, requestId, domainVersion, confirmed = true) =>
  rpc(n,'select public.student_review_school_email_verification($1,$2,$3,$4,$5) as value',[
    requestId,1,'Confirmed enrollment through the school.',confirmed,domainVersion,
  ]);
async function addSchoolMember(n, domain, {school = 'Local School', confirmed = true} = {}) {
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() end)',[id(n),schoolMemberEmail(n,domain),confirmed]);
  await db.query('insert into public.profiles(id,name,school) values($1,$2,$3)',[id(n),`Test student ${n}`,school]);
}
const schoolMemberEmail = (n, domain) => `school-member${n}@${domain}`;

test('school email domains are private, admin-managed and versioned',async()=>{
  const domain = 'registry.example.invalid';
  await denies(()=>schoolDomains(3));
  await denies(()=>saveSchoolDomain(3,domain));
  await denies(()=>as(1,'select * from interoom_private.school_email_domains'));
  await invalid(()=>saveSchoolDomain(1,'*.registry.example.invalid'));
  const added = await saveSchoolDomain(1,domain);
  assert.equal(added.domain,domain);
  assert.equal(added.eligibility_criteria,schoolCriteria);
  assert.equal(added.active,true);
  assert.ok((await schoolDomains(1)).items.some(item=>item.domain===domain));
  await assert.rejects(()=>saveSchoolDomain(1,domain.toUpperCase()),e=>e.code==='23505');
  const disabled = await saveSchoolDomain(1,domain,{version:added.version,active:false});
  assert.equal(disabled.active,false);
  assert.equal(disabled.version,added.version+1);
  await stale(()=>saveSchoolDomain(1,domain,{version:added.version}));
});

test('school email requests require the confirmed account domain and saved school and remain private',async()=>{
  const domain = 'students.example.invalid';
  const approval = await saveSchoolDomain(1,domain);
  const email = schoolMemberEmail(56,domain);
  for(const n of [57,58,59]) {
    assert.equal((await status(n)).school_email_option,null);
    await assert.rejects(()=>requestWithSchoolEmail(n));
    assert.equal((await status(n)).request,null);
  }
  await denies(()=>requestWithSchoolEmail(60));
  assert.deepEqual((await status(56)).school_email_option,{domain,eligibility_criteria:schoolCriteria});
  const manual = await request(56);
  await assert.rejects(()=>requestWithSchoolEmail(56));
  await cancel(56,manual);
  const rid = await requestWithSchoolEmail(56);
  const own = await status(56);
  assert.equal(own.request.status,'pending');
  assert.equal(own.badge,null);
  assert.equal(own.request.school_email_domain,domain);
  assert.equal(own.request.school_email_fingerprint,undefined);
  assert.ok(!JSON.stringify(own).includes(email));
  assert.equal((await status(57)).request,null);
  await invalid(()=>request(56));
  const item = (await queue(1)).items.find(item=>item.id===rid);
  assert.equal(item.school_email_domain,domain);
  assert.ok(item.school_email_verified_at);
  assert.equal(item.school_email_fingerprint,undefined);
  assert.equal(item.school_email_eligibility_criteria,schoolCriteria);
  assert.equal(item.school_email_domain_version,approval.version);
  assert.equal(item.email,null);
  await approveSchoolEmail(1,rid,approval.version);
  assert.equal((await status(56)).badge.school,'Local School');
});

test('school email approval requires another admin, current evidence and an eligibility attestation',async()=>{
  const domain = 'eligibility.example.invalid';
  const initial = await saveSchoolDomain(1,domain);
  const email = schoolMemberEmail(61,domain);
  await db.query('insert into interoom_private.admins(user_id) values($1)',[id(61)]);
  const rid = await requestWithSchoolEmail(61);
  await denies(()=>approveSchoolEmail(61,rid,initial.version));
  await denies(()=>approveSchoolEmail(3,rid,initial.version));
  await assert.rejects(()=>review(1,rid));
  await assert.rejects(()=>approveSchoolEmail(1,rid,initial.version,false));

  const disabled = await saveSchoolDomain(1,domain,{version:initial.version,active:false});
  assert.equal((await queue(1)).items.find(item=>item.id===rid).school_email_domain_version,null);
  await assert.rejects(()=>approveSchoolEmail(1,rid,disabled.version));
  const active = await saveSchoolDomain(1,domain,{version:disabled.version,criteria:'Confirm current enrollment with the school registrar.'});
  await assert.rejects(()=>approveSchoolEmail(1,rid,initial.version));
  // Supabase can confirm a new address without changing email_confirmed_at.
  await db.query('update auth.users set email=$2 where id=$1',[id(61),`new-address@${domain}`]);
  assert.equal((await status(61)).school_email_option.domain,domain);
  assert.equal((await queue(1)).items.find(item=>item.id===rid).school_email_domain_version,null);
  await stale(()=>approveSchoolEmail(1,rid,active.version));
  await db.query("update auth.users set email=$2,email_confirmed_at=email_confirmed_at+interval '1 second' where id=$1",[id(61),email]);
  assert.equal((await queue(1)).items.find(item=>item.id===rid).school_email_domain_version,null);
  await stale(()=>approveSchoolEmail(1,rid,active.version));
  await db.query('update auth.users set email=$2 where id=$1',[id(61),'member61@personal.example.invalid']);
  await assert.rejects(()=>approveSchoolEmail(1,rid,active.version));
  assert.equal((await status(61)).badge,null);

  await review(1,rid,'reject');
  const manual = await request(61);
  await review(1,manual);
  assert.equal((await status(61)).badge.school,'Local School');
});

test('report rate limit and queue pagination are enforced',async()=>{
  for(let i=0;i<10;i++) await report(21,'post',await insert(22,'posts',`Reported fixture ${i}`));
  await assert.rejects(async()=>report(21,'post',await insert(22,'posts','Over limit')),e=>e.code==='P0001');
  for(let n=23;n<=53;n++) await request(n);
  const first=await queue(1),second=await queue(1,'verification','pending',1);
  assert.equal(first.items.length,25);assert.ok(second.items.length>0);
  assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,first.items.length+second.items.length);
});

test('client sends versioned decisions and permits only HTTPS school links',async()=>{
  const calls=[];const api=createTrustApi({rpc:async(name,args)=>{calls.push({name,args});return{data:true,error:null};}});
  await api.review('verification',{id:'request',version:3},'approve',' checked ');
  assert.deepEqual(calls[0],{name:'student_review_verification',args:{request_id:'request',expected_version:3,decision:'approve',review_note:'checked'}});
  const schoolRequest = { id: 'school-request', version: 2, school_email_domain: 'students.example.invalid', school_email_domain_version: 4 };
  await api.review('verification',schoolRequest,'approve',' confirmed eligibility ',true);
  assert.deepEqual(calls[1], {
    name: 'student_review_school_email_verification',
    args: { request_id: 'school-request', expected_version: 2, review_note: 'confirmed eligibility', criteria_confirmed: true, expected_domain_version: 4 },
  });
  for(const value of ['javascript:alert(1)','https://user:pass@example.com','data:text/html,hello','http://example.com']) assert.equal(schoolWebsite(value),null);
  assert.equal(schoolWebsite('https://school.example/'),'https://school.example/');
  assert.match(trustError({code:'40001'}),/Refresh/);
});
