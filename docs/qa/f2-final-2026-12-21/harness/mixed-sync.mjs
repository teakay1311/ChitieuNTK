import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8'));
const db=new Client({connectionString:f.database}),gate=new Client({connectionString:f.database});await db.connect();await gate.connect();
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}}),results=[];
const wait=async(test)=>{const end=Date.now()+4000;while(Date.now()<end){const value=await test();if(value)return value;await new Promise(r=>setTimeout(r,10));}throw Error('Scheduling barrier not reached');};
const send=async(name,data,receipt=false)=>{const r=await api.post('/api/v1/rpc/'+name,{data,headers:receipt?{Prefer:'ntk-save-receipt=v1'}:{}});return {status:r.status(),body:await r.json(),receipt:r.headers()['x-chitieu-save-receipt']??null};};
try{
 assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 await api.post('/api/v1/rpc/bootstrap_user_data',{data:{}});
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at).id;
 await db.query("update public.category_suggestion_model_state set status='ready' where user_id=$1",[f.users[0]]);
 const today=new Date().toISOString().slice(0,10);
 assert.equal((await send('save_expense_v3',{p_expense_id:randomUUID(),p_amount:1,p_category_id:cat,p_date:today,p_timestamp:1,p_note:'coffee',p_suggestion_proposal_id:null})).status,200);
 await db.query(`create function public.qa_f2_mix() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
 begin if new.note like 'F2MIX|%' then
 perform set_config('deadlock_timeout',case when (split_part(new.note,'|',4)='A coffee' and split_part(new.note,'|',2)='sync') or (split_part(new.note,'|',4)='B coffee' and split_part(new.note,'|',2)='batch') then '500ms' else '5s' end,true);
 if split_part(new.note,'|',4)='A coffee' then perform pg_advisory_xact_lock(hashtextextended('F2MIX:'||split_part(new.note,'|',3),0));end if;
 end if;return new;end$$;
 create trigger zz_qa_f2_mix before insert on public.expenses for each row execute function public.qa_f2_mix()`);
 for(const sync of ['sync_offline_expense_draft','sync_offline_expense_draft_v2','sync_offline_expense_draft_v3'])for(const victim of ['sync','batch']){
  const tag=randomUUID(),items=['A','B'].map(letter=>({id:randomUUID(),amount:42000,categoryId:cat,date:today,timestamp:1,note:`F2MIX|${victim}|${tag}|${letter} coffee`}));
  await gate.query('begin');await gate.query("select pg_advisory_xact_lock(hashtextextended($1,0))",['F2MIX:'+tag]);
  const gatePid=gate.processID;
  const a=items[0],pendingSync=send(sync,{p_expense_id:a.id,p_amount:a.amount,p_category_id:a.categoryId,p_date:a.date,p_timestamp:a.timestamp,p_note:a.note,...(sync.endsWith('_v2')?{p_suggestion_context:null}:sync.endsWith('_v3')?{p_suggestion_proposal_id:null}:{})}).catch(e=>({error:String(e)}));
  const syncPid=await wait(async()=> (await db.query('select pid from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[gatePid])).rows[0]?.pid);
  const pendingBatch=send('save_expenses_v3',{p_expenses:[items[1],items[0]]},true).catch(e=>({error:String(e)}));
  const batchPid=await wait(async()=> (await db.query('select pid from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[syncPid])).rows[0]?.pid);
  await gate.query('commit');
  const [s,b]=await Promise.all([pendingSync,pendingBatch]);
  const traces=(await readFile(new URL('query-trace.jsonl',dir),'utf8')).trim().split('\n').map(JSON.parse).filter(t=>[syncPid,batchPid].includes(t.pid));
  const failures=traces.filter(t=>t.error==='40P01');
  const rows=(await db.query('select e.id,count(f.expense_id)::int as feedback from public.expenses e left join public.category_suggestion_feedback f on f.expense_id=e.id where e.id=any($1::uuid[]) group by e.id',[items.map(x=>x.id)])).rows;
  results.push({sync,victim,syncPid,batchPid,s,b,rows,traces});
  await writeFile(new URL('mixed-sync.json',dir),JSON.stringify(results,null,2));
  assert.equal(s.status,200);assert.deepEqual(s.body,{status:'saved'});assert.equal(s.receipt,null);assert.equal(b.status,200);
  assert.equal(JSON.parse(b.receipt).createdIds.length,victim==='sync'?2:1);assert.equal(rows.length,2);assert.ok(rows.every(x=>x.feedback===1));
  assert.equal(failures.length,1);assert.equal(failures[0].pid,victim==='sync'?syncPid:batchPid);
  for(const pid of [syncPid,batchPid]){const t=traces.filter(x=>x.pid===pid);assert.equal(t.filter(x=>x.sql.startsWith('begin')).length,pid===failures[0].pid?2:1);assert.equal(t.filter(x=>x.sql==='commit').length,1);}
  console.log(JSON.stringify({sync,victim,statuses:[s.status,b.status],created:JSON.parse(b.receipt).createdIds.length,realDeadlocks:failures.length}));
 }
}finally{await gate.query('rollback');await db.query('drop trigger if exists zz_qa_f2_mix on public.expenses;drop function if exists public.qa_f2_mix()');await gate.end();await db.end();await api.dispose();}
