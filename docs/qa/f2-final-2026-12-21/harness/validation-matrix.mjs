import assert from 'node:assert/strict';import {readFile,writeFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {Client} from 'pg';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8')),db=new Client({connectionString:f.database}),lock=new Client({connectionString:f.database});await db.connect();await lock.connect();
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}}),results=[];
const call=async(name,data,receipt)=>{const start=Date.now(),r=await api.post('/api/v1/rpc/'+name,{data,headers:receipt?{Prefer:'ntk-save-receipt=v1'}:{}});return {status:r.status(),body:await r.json(),receipt:r.headers()['x-chitieu-save-receipt']??null,elapsed:Date.now()-start};};
const hold=async(id)=>{await lock.query('begin');await lock.query("select pg_advisory_xact_lock(hashtextextended($1::uuid::text||':'||$2::uuid::text,0))",[f.users[0],id]);};
try{assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at).id,date=new Date().toISOString().slice(0,10),hidden=randomUUID();
 await db.query("insert into public.categories(id,user_id,name,icon,color,hidden_at) values($1,$2,'F2 Hidden','Utensils','#ff0000',now())",[hidden,f.users[0]]);
 for(const v of [2,3])for(const receipt of [false,true]){
  const id=randomUUID(),good={p_expense_id:id,p_amount:1,p_category_id:cat,p_date:date,p_timestamp:1,p_note:'validation',...(v===2?{p_suggestion_context:null}:{p_suggestion_proposal_id:null})};
  await hold(id);
  try{for(const [field,value,message] of [['p_amount',null,'EXPENSE_INVALID'],['p_amount',0,'EXPENSE_INVALID'],['p_category_id',null,'EXPENSE_INVALID'],['p_date',null,'EXPENSE_INVALID'],['p_timestamp',null,'EXPENSE_INVALID'],['p_expense_id','bad','INVALID_REQUEST'],['p_date','not-a-date','INVALID_REQUEST'],['p_timestamp','oops','INVALID_REQUEST']]){
   const r=await call('save_expense_v'+v,{...good,[field]:value},receipt);results.push({kind:'single',v,receipt,field,value,r});assert.equal(r.status,400);assert.equal(r.body.message,message);assert.equal(r.receipt,null);assert.ok(r.elapsed<1500);
  }}finally{await lock.query('rollback');}
  for(const kind of ['invalid','hidden','conflict'])for(const reversed of [false,true]){
   const bad={id:randomUUID(),amount:1,categoryId:cat,date,timestamp:1,note:'bad'},later={...bad,id:randomUUID(),note:'later'};
   if(kind==='invalid')bad.amount=null;
   if(kind==='hidden')bad.categoryId=hidden;
   if(kind==='conflict'){
    assert.equal((await call('save_expenses_v'+v,{p_expenses:[bad]},false)).status,200);bad.amount=2;
   }
   await hold(later.id);
   const pending=call('save_expenses_v'+v,{p_expenses:reversed?[later,bad]:[bad,later]},receipt);
   if(reversed){let blocked=false;for(let i=0;i<200;i++){if((await db.query('select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[lock.processID])).rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.ok(blocked,'reverse payload reaches later UUID first');await lock.query('rollback');}
   const r=await pending;if(!reversed)await lock.query('rollback');results.push({kind:'batch-'+kind,v,receipt,reversed,r});assert.equal(r.status,400);assert.equal(r.body.message,kind==='invalid'?'EXPENSE_INVALID':kind==='hidden'?'CATEGORY_NEEDS_REVIEW':'OFFLINE_DRAFT_CONFLICT');assert.equal(r.receipt,null);
   assert.equal((await db.query('select count(*)::int as n from public.expenses where id=$1',[later.id])).rows[0].n,0);
  }
 }
 await writeFile(new URL('validation-matrix.json',dir),JSON.stringify(results,null,2));console.log(JSON.stringify({cases:results.length,scalarFailFast:true,batchPayloadOrderPreserved:true,atomic:true}));
}finally{await lock.query('rollback');await lock.end();await db.end();await api.dispose();}
