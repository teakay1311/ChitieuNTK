import assert from 'node:assert/strict';
import { request } from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
const f=JSON.parse(await readFile(new URL('fixture.json',import.meta.url),'utf8'));
const admin=new Client({connectionString:f.database});await admin.connect();
await admin.query("update public.app_feature_flags set enabled=true where key='category_suggestions_v3'");
await admin.end();
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url,'CF-Connecting-IP':'192.0.2.40'}});
const evidence=[];
const call=async(name,data,receipt=false,status=200)=>{
 const response=await api.post('/api/v1/rpc/'+name,{data,headers:receipt?{Prefer:'ntk-save-receipt=v1'}:{}});
 const body=await response.json();assert.equal(response.status(),status,JSON.stringify(body));
 const raw=response.headers()['x-chitieu-save-receipt'];const meta=raw?JSON.parse(raw):null;
 if(status!==200)assert.equal(meta,null);if(raw)assert.ok(raw.length<=4096);
 return {body,meta};
};
try{
 assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 await call('bootstrap_user_data',{});await call('initialize_category_suggestions_v3',{});
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at);
 const date=new Date().toISOString().slice(0,10);
 const make=(amount=31000,note='receipt QA')=>({id:randomUUID(),amount,categoryId:cat.id,date,timestamp:Date.now(),note});
 const single=(row,v)=>({p_expense_id:row.id,p_amount:row.amount,p_category_id:row.categoryId,p_date:row.date,p_timestamp:row.timestamp,p_note:row.note,[v===2?'p_suggestion_context':'p_suggestion_proposal_id']:null});
 const rowsByIds=async ids=>await(await api.get('/api/v1/expenses?id=in.('+ids.join(',')+')')).json();
 const patch=async(id,data)=>assert.ok((await api.patch('/api/v1/expenses?id=eq.'+id,{data})).ok());
 for(const v of [2,3]){
  const row=make();const name='save_expense_v'+v;
  assert.deepEqual((await call(name,single(row,v),true)).meta.createdIds,[row.id]);
  assert.deepEqual((await call(name,single(row,v),true)).meta.createdIds,[]);
  await patch(row.id,{deleted_at:new Date().toISOString()});
  const deleted=await call(name,single(row,v),true);assert.deepEqual(deleted.meta.createdIds,[]);assert.ok(deleted.body[0].deleted_at);
  await patch(row.id,{deleted_at:null});assert.deepEqual((await call(name,single(row,v),true)).meta.createdIds,[]);
  assert.equal((await call(name,single({...row,amount:99},v),true,400)).body.message,'OFFLINE_DRAFT_CONFLICT');
  const legacy=await call(name,single(row,v));assert.equal(legacy.meta,null);assert.equal(legacy.body[0].id,row.id);
  const fresh=make(57000);const batch='save_expenses_v'+v;
  assert.deepEqual((await call(batch,{p_expenses:[row,fresh]},true)).meta.createdIds,[fresh.id]);
  const duplicate=make();const doubled=await call(batch,{p_expenses:[duplicate,duplicate]},true);
  assert.equal(doubled.body.length,2);assert.deepEqual(doubled.meta.createdIds,[duplicate.id]);
  const bad=make();await call(batch,{p_expenses:[bad,{...bad,amount:99}]},true,400);assert.deepEqual(await rowsByIds([bad.id]),[]);
  evidence.push({version:v,fresh:true,confirmation:true,deleted:true,manualRestore:true,conflict:true,oldClientBodyUnchanged:true,mixedBatch:true,duplicateDedup:true,duplicateConflictAtomic:true});
 }
 const race=make();const racing=await Promise.all([call('save_expense_v3',single(race,3),true),call('save_expense_v3',single(race,3),true)]);
 assert.deepEqual(racing.map(x=>x.meta.createdIds.length).sort(),[0,1]);
 const reverse=[make(),make()];const reversed=await Promise.all([call('save_expenses_v3',{p_expenses:reverse},true),call('save_expenses_v3',{p_expenses:[...reverse].reverse()},true)]);
 assert.deepEqual(reversed.map(x=>x.meta.createdIds.length).sort(),[0,2]);
 const tomb=make();await call('discard_offline_expense_draft',{p_expense_id:tomb.id});await call('save_expense_v3',single(tomb,3),true,400);
 const atomic=make();await call('save_expenses_v3',{p_expenses:[atomic,tomb]},true,400);assert.deepEqual(await rowsByIds([atomic.id]),[]);
 const hundred=Array.from({length:100},()=>make(1000));assert.equal((await call('save_expenses_v3',{p_expenses:hundred},true)).meta.createdIds.length,100);
 const twenty=Array.from({length:19},()=>make(1000));await call('save_expenses_v3',{p_expenses:[...twenty,tomb]},true,400);
 assert.equal((await rowsByIds(hundred.map(x=>x.id))).length,100);assert.equal((await rowsByIds(twenty.map(x=>x.id))).length,0);
 const lost=make();await call('save_expense_v3',single(lost,3),true);assert.deepEqual((await call('save_expense_v3',single(lost,3),true)).meta.createdIds,[]);
 for(const bad of [null,[],Array.from({length:101},()=>make())])await call('save_expenses_v3',{p_expenses:bad},true,400);
 evidence.push({raceOneCreator:true,reverseOrderBatchOneCreator:true,tombstoneAtomic:true,chunk100Committed20RolledBack:true,responseLostRetryNoNewUndo:true,invalidBatchErrorsPreserved:true});
 console.log('RECEIPT_API_PASS',JSON.stringify(evidence));await writeFile(new URL('receipt-api.json',import.meta.url),JSON.stringify(evidence,null,2));
}finally{await api.dispose();}
