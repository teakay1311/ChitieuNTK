import assert from 'node:assert/strict';import {readFile,writeFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {Client} from 'pg';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const root='/Users/teakay/Downloads/ỨNG DỤNG + EXTENSIONS/ChitieuNTK/',dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8')),db=new Client({connectionString:f.database});await db.connect();
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}}),results=[];
const call=async(name,data,expected=200)=>{const r=await api.post('/api/v1/rpc/'+name,{data,headers:{Prefer:'ntk-save-receipt=v1'}}),body=await r.json(),receipt=r.headers()['x-chitieu-save-receipt']??null;assert.equal(r.status(),expected,JSON.stringify(body));return {name,status:r.status(),body,receipt};};
const fresh=await readFile(root+'db/migrations/20261221030000_save_receipt_metadata.sql','utf8');
try{assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at).id;
 const data=(id=randomUUID())=>({p_expense_id:id,p_amount:42000,p_category_id:cat,p_date:new Date().toISOString().slice(0,10),p_timestamp:1,p_note:'compatibility coffee'});
 const previous=await readFile(root+'db/migrations/20261221020000_suggestion_and_save_integrity.sql','utf8');
 const old=previous.match(/create or replace function public\.save_expense_v3\([^$]+\$\$[\s\S]*?\$\$;/i)[0];await db.query(old);
 const unknown=await call('save_expense_v3',{...data(),p_suggestion_proposal_id:null});assert.equal(unknown.receipt,null);results.push({oldSqlSuccessfulUnknownReceipt:true,...unknown});await db.query(fresh);
 for(const v of ['', '_v2','_v3']){
  const single={...data(),...(v==='_v2'?{p_suggestion_context:null}:v==='_v3'?{p_suggestion_proposal_id:null}:{})},name='sync_offline_expense_draft'+v;
  const saved=await call(name,single);assert.deepEqual(saved.body,{status:'saved'});assert.equal(saved.receipt,null);
  const same=await call(name,single);assert.deepEqual(same.body,{status:'saved'});
  const conflict=await call(name,{...single,p_amount:1},400);assert.equal(conflict.body.message,'OFFLINE_DRAFT_CONFLICT');assert.equal(conflict.receipt,null);
  await db.query('update public.expenses set deleted_at=now() where id=$1',[single.p_expense_id]);const cancelled=await call(name,single);assert.deepEqual(cancelled.body,{status:'cancelled'});
  results.push({name,saved:saved.status,confirmation:same.status,conflict:conflict.body.message,deletedCancelled:cancelled.body.status,noReceipt:true});
 }
 await writeFile(new URL('compatibility.json',dir),JSON.stringify(results,null,2));console.log(JSON.stringify({oldSqlUnknown200:true,syncSavedConflictCancelled:3,noReceiptOnSync:true}));
}finally{await db.query(fresh);await db.end();await api.dispose();}
