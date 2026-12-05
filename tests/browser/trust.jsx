// Isolated fixtures and actual components/RPCs. Never touches production users.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PGlite } from '@electric-sql/pglite';
import { StudentVerification, TrustAdmin, StudentBadge } from '../../src/trust';
import { createTrustApi } from '../../src/trust-api';
import { storageFixture } from '../helpers/storage';
import '../../src/style.css';
const migrations = import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true });
const asset = '/node_modules/@electric-sql/pglite/dist/';
document.getElementById('root').textContent = 'Starting isolated verification database…';
const db = new PGlite({ dataDir:'idb://interoom-trust-qa-2', fsBundle:await (await fetch(asset+'pglite.data')).blob(), pgliteWasmModule:await WebAssembly.compile(await (await fetch(asset+'pglite.wasm')).arrayBuffer()), initdbWasmModule:await WebAssembly.compile(await (await fetch(asset+'initdb.wasm')).arrayBuffer()) });
await db.waitReady;
const ids = ['70000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000002'];
if (!(await db.query("select to_regclass('public.profiles') as exists")).rows[0].exists) {
  await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to anon,authenticated;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),deleted_at timestamptz,is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;create publication supabase_realtime;`);
  await db.exec(storageFixture);
  const files = Object.keys(migrations).sort();
  const snapshot = files.findIndex(file => file.includes('required_registration'));
  for (const path of files.slice(0, snapshot)) await db.exec(migrations[path]);
  for (let i=0;i<2;i++) {
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[ids[i],`localtrust${i}@example.invalid`]);
    await db.query('insert into public.profiles(id,name,school) values($1,$2,$3)',[ids[i],i?'Local student':'Local admin','Local school']);
  }
  await db.query('insert into interoom_private.admins(user_id) values($1)',[ids[0]]);
  const post=(await db.query('insert into public.posts(author_id,room_id,body) values($1,$2,$3) returning id',[ids[1],'general','Local moderation fixture — this is only a test post.'])).rows[0].id;
  await db.exec('begin;set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)",[ids[0]]);
  await db.query('insert into public.reports(target_kind,target_id,reason) values($1,$2,$3)',['post',post,'Local report fixture for UI checks.']);
  await db.exec('commit');
  for (const path of files.slice(snapshot)) await db.exec(migrations[path]);
}
let queue=Promise.resolve();
function run(user,sql,args=[]) {
  const next=queue.then(async()=>{
    try { await db.exec('begin;set local role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);const result=await db.query(sql,args);await db.exec('commit');return result; }
    catch(e) { await db.exec('rollback');throw e; }
  });queue=next.then(()=>{},()=>{});return next;
}
const apis=ids.map(user=>createTrustApi({rpc:async(name,args={})=>{
  try { const keys=Object.keys(args);const result=await run(user,`select to_jsonb(value) as value from public.${name}(${keys.map((key,i)=>`${key} => $${i+1}`).join(',')}) value`,Object.values(args));return{data:result.rows[0]?.value,error:null}; }
  catch(e) { return{data:null,error:{code:e.code,message:e.message}}; }
}}));
function Community() {
  const [posts,setPosts]=useState(null),[badge,setBadge]=useState(null);
  async function refresh() { setPosts((await run(ids[0],'select body from public.posts')).rows);setBadge((await run(ids[0],'select user_id from public.student_verifications where user_id=$1',[ids[1]])).rows[0]); }
  useEffect(()=>{refresh();},[]);
  return <section><h1>Local community</h1><StudentBadge verification={badge}/><button className="account" onClick={refresh}>Refresh community</button>{posts?.map((p,i)=><p key={i}>{p.body}</p>)}{posts?.length===0&&<p>No visible posts.</p>}</section>;
}
function QA() {
  const [view,setView]=useState('student');
  return <main style={{maxWidth:850,margin:'auto',padding:20}}><p>Isolated local fixtures — no production accounts.</p><nav className="view-switch trust-tabs">{[['student','Student'],['verification','Admin verification'],['report','Admin reports'],['community','Community']].map(([v,label])=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{label}</button>)}</nav>
    {view==='student'?<StudentVerification key={view} userId={ids[1]} eligible signIn={()=>{}} api={apis[1]}/>:view==='community'?<Community/>:<TrustAdmin key={view} userId={ids[0]} kind={view} api={apis[0]}/>}
  </main>;
}
createRoot(document.getElementById('root')).render(<QA/>);
