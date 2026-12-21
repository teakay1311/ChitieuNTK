// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DatabaseError } from 'pg';
const state=vi.hoisted(() => ({error:null as any, errors:[] as unknown[], commitError:null as unknown,
 metadataError:null as unknown, rollbackError:null as unknown, metadataVersion:'1', metadataIds:null as string | null,
 afterRpc:null as (()=>void) | null, afterCommit:null as (()=>void) | null,
 queries:[] as string[], calls:[] as {sql:string;values:unknown[]}[], existing:[] as {id:string}[], record:null as any, records:null as any[] | null}));
vi.mock('./auth', () => ({ desktopOrigin:'http://desktop.local', createAuth:() => ({api:{getSession:async () => ({user:{id:'user',email:'qa@example.test'}})}}) }));
vi.mock('pg', async importOriginal => ({
 ...await importOriginal<typeof import('pg')>(),
 Pool:class { async end() {} },
 Client:class { on() {} async connect() {} async end() {} async query(sql: string, values:unknown[] = []) {
   state.queries.push(sql);
   state.calls.push({sql,values:[...values]});
   if(sql === 'commit') {if(state.commitError) throw state.commitError===true?{code:'XX000'}:state.commitError;state.afterCommit?.();}
   if(sql === 'rollback' && state.rollbackError) throw state.rollbackError;
   if(sql.startsWith('select id from public.expenses')) return {rows:state.existing};
   if(sql.includes("current_setting('ntk.save_receipt_version'")) {
     if(state.metadataError) throw state.metadataError;
     return {rows:[{version:state.metadataVersion,ids:state.metadataIds??JSON.stringify(state.existing.length?[]:(state.records??[state.record]).filter(Boolean).map(x=>x.id))}]};
   }
   if(sql.startsWith('select to_jsonb')) {
     state.afterRpc?.();
     const error=state.errors.shift();if(error)throw error;
     if(state.error) throw state.error;
     return {rows:(state.records ?? [state.record]).map(data => ({data}))};
   }
   return {rows:[],command:sql==='rollback'?'ROLLBACK':sql.toUpperCase()};
 } },
}));
import worker from './index';
const env={MAINTENANCE_MODE:'off',AUTH_SECRET:'qa-only',APP_URL:'http://localhost',LOCAL_AUTH_DB_URL:'qa',LOCAL_APP_DB_URL:'qa'} as any;
beforeEach(() => { state.error=null;state.errors=[];state.commitError=null;state.metadataError=null;state.rollbackError=null;
 state.metadataVersion='1';state.metadataIds=null;state.afterRpc=null;state.afterCommit=null;state.calls=[];
 state.queries=[];state.existing=[];state.record=null;state.records=null;vi.spyOn(console,'error').mockImplementation(()=>{}); });
afterEach(()=>vi.restoreAllMocks());
it.each([['23502',400,'INVALID_REQUEST'],['23503',409,'CONFLICT'],['42501',403,'FORBIDDEN'],['P0001',400,'EXPENSE_CANCELLED']])
 ('maps PostgreSQL %s without changing the error envelope',async (code,status,message) => {
  state.error={code,message:'EXPENSE_CANCELLED'};
  const response=await worker.fetch(new Request('http://localhost/api/v1/rpc/get_category_suggestion_status_v3',{method:'POST',body:'{}'}),env);
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({code,message,details:null,hint:null});
 });
it('allows read-only status during maintenance and blocks save',async () => {
  state.error={code:'23502'};
  const request=(name:string) => new Request('http://localhost/api/v1/rpc/'+name,{method:'POST',body:'{}'});
  expect((await worker.fetch(request('save_expense_v3'),{...env,MAINTENANCE_MODE:'on'})).status).toBe(503);
  expect((await worker.fetch(request('get_category_suggestion_status_v3'),{...env,MAINTENANCE_MODE:'on'})).status).toBe(400);
 });

const receiptId='91111111-1111-4111-8111-111111111151';
const receiptRequest=() => new Request('http://localhost/api/v1/rpc/save_expense_v3',{method:'POST',
 headers:{Prefer:'return=representation, ntk-save-receipt=v1'},body:JSON.stringify({p_expense_id:receiptId,
 p_amount:31000,p_category_id:receiptId,p_date:'2026-12-21',p_timestamp:1,p_note:'QA',p_suggestion_proposal_id:null})});
it.each([false,true])('commits SQL creation metadata without prelocking before validation (existing=%j)',async existing => {
 state.existing=existing?[{id:receiptId}]:[];
 state.record={id:receiptId,user_id:'user',deleted_at:null};
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(200);
 expect(JSON.parse(response.headers.get('x-chitieu-save-receipt')!)).toEqual({v:1,createdIds:existing?[]:[receiptId]});
 expect(state.queries[0]).toBe('begin isolation level read committed');
 expect(state.queries.some(sql=>sql.includes('pg_advisory_xact_lock'))).toBe(false);
 expect(state.queries.some(sql=>sql.startsWith('select id from public.expenses'))).toBe(false);
 expect(state.queries.some(sql=>sql.includes("current_setting('ntk.save_receipt_version'"))).toBe(true);
 expect(state.queries.at(-1)).toBe('commit');
});

const pgError=(code:string,message='forced failure')=>Object.assign(new DatabaseError(message,0,'error'),{code});
const saveNames=['save_expense_v2','save_expenses_v2','save_expense_v3','save_expenses_v3',
 'sync_offline_expense_draft','sync_offline_expense_draft_v2','sync_offline_expense_draft_v3'];
const expenseRequest=(name:string,receipt=true)=>{
 const payload={p_expense_id:receiptId,p_amount:31000,p_category_id:receiptId,p_date:'2026-12-21',p_timestamp:1,p_note:'QA',
  ...(name.endsWith('_v2')?{p_suggestion_context:null}:name.endsWith('_v3')?{p_suggestion_proposal_id:null}:{})};
 return new Request('http://localhost/api/v1/rpc/'+name,{method:'POST',headers:receipt?{Prefer:'ntk-save-receipt=v1'}:{},
  body:JSON.stringify(name.startsWith('save_expenses_')?{p_expenses:[{id:receiptId,amount:31000,categoryId:receiptId,date:'2026-12-21',timestamp:1,note:'QA'}]}:payload)});
};
it.each(saveNames.flatMap(name=>[true,false].map(receipt=>({name,receipt}))))('recovers one aborted RPC with the same input ($name, receipt=$receipt)',async ({name,receipt})=>{
 state.errors=[pgError('40P01')];state.record={id:receiptId,user_id:'user',deleted_at:null,status:'saved'};
 const request=expenseRequest(name,receipt),read=vi.spyOn(request.body!,'getReader');
 const response=await worker.fetch(request,env);
 expect(response.status).toBe(200);expect(read).toHaveBeenCalledTimes(1);
 expect(state.queries.filter(sql=>sql.startsWith('begin'))).toHaveLength(2);
 expect(state.queries.filter(sql=>sql==='rollback')).toHaveLength(1);
 expect(state.queries.filter(sql=>sql==='commit')).toHaveLength(1);
 const calls=state.calls.filter(x=>x.sql.startsWith('select to_jsonb'));
 expect(calls).toHaveLength(2);expect(calls[1]).toEqual(calls[0]);
 const resets=state.calls.filter(x=>x.sql.includes("set_config('ntk.save_receipt_requested'"));
 expect(resets).toHaveLength(2);expect(resets[1]).toEqual(resets[0]);
 expect(response.headers.has('x-chitieu-save-receipt')).toBe(receipt&&name.startsWith('save_'));
});
it.each(['40P01','57014','55P03','40001','23503','P0001','fake','network','rollback','metadata','commit'])(
 'does not retry outside the exact execute boundary (%s)',async kind=>{
  state.record={id:receiptId,user_id:'user',deleted_at:null};
  if(kind==='40P01')state.errors=[pgError('40P01'),pgError('40P01')];
  else if(kind==='fake')state.errors=[{code:'40P01'}];
  else if(kind==='network')state.errors=[new TypeError('network failure')];
  else if(kind==='rollback'){state.errors=[pgError('40P01')];state.rollbackError=new Error('lost rollback ACK');}
  else if(kind==='metadata')state.metadataError=pgError('40P01');
  else if(kind==='commit')state.commitError=pgError('40P01');
  else state.errors=[pgError(kind,kind==='P0001'?'EXPENSE_INVALID':undefined)];
  const response=await worker.fetch(receiptRequest(),env);
  expect(response.status).toBe(kind==='23503'?409:kind==='P0001'?400:500);
  expect(response.headers.has('x-chitieu-save-receipt')).toBe(false);
  expect(response.headers.has('x-chitieu-mutation')).toBe(false);
  expect(state.queries.filter(sql=>sql.startsWith('begin'))).toHaveLength(kind==='40P01'?2:1);
});
it('keeps cleanup failure as internal error even when the original error mapped to 400',async()=>{
 state.errors=[pgError('P0001','EXPENSE_INVALID')];state.rollbackError=new Error('lost rollback ACK');
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(500);expect(await response.json()).toEqual({code:'INTERNAL_ERROR',message:'INTERNAL_ERROR',details:null,hint:null});
 expect(state.queries.filter(sql=>sql==='rollback')).toHaveLength(1);
});
it('does not retry non-allowlisted RPCs',async()=>{
 state.errors=[pgError('40P01')];
 const response=await worker.fetch(new Request('http://localhost/api/v1/rpc/get_category_suggestion_status_v3',{method:'POST',body:'{}'}),env);
 expect(response.status).toBe(500);expect(state.queries.filter(sql=>sql==='begin')).toHaveLength(1);
});
it.each(['missing','corrupt','wrong-id','version'])('keeps committed rows without inventing receipt proof (%s)',async kind=>{
 state.record={id:receiptId,user_id:'user',deleted_at:null};
 if(kind==='missing')state.metadataVersion='';
 if(kind==='corrupt')state.metadataIds='not JSON';
 if(kind==='wrong-id')state.metadataIds=JSON.stringify(['91111111-1111-4111-8111-111111111199']);
 if(kind==='version')state.metadataVersion='2';
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(200);expect(response.headers.has('x-chitieu-save-receipt')).toBe(false);
 expect(state.queries.at(-1)).toBe('commit');
});
it('rolls back even after the SQL budget is exhausted and does not start COMMIT',async()=>{
 const clock=vi.spyOn(performance,'now').mockReturnValue(0);
 state.record={id:receiptId,user_id:'user',deleted_at:null};state.afterRpc=()=>{clock.mockReturnValue(10001);};
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(500);expect(state.queries.at(-1)).toBe('rollback');expect(state.queries).not.toContain('commit');
 expect(state.queries.filter(sql=>sql.startsWith('begin'))).toHaveLength(1);
});
it('preserves an acknowledged COMMIT even if its ACK arrives after the SQL budget',async()=>{
 const clock=vi.spyOn(performance,'now').mockReturnValue(0);
 state.record={id:receiptId,user_id:'user',deleted_at:null};state.afterCommit=()=>{clock.mockReturnValue(10001);};
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(200);expect(response.headers.has('x-chitieu-save-receipt')).toBe(true);expect(state.queries.at(-1)).toBe('commit');
});
it('does not expose a success receipt after a failed commit',async () => {
 state.record={id:receiptId,user_id:'user',deleted_at:null};state.commitError=true;
 const response=await worker.fetch(receiptRequest(),env);
 expect(response.status).toBe(500);
 expect(response.headers.has('x-chitieu-save-receipt')).toBe(false);
 expect(state.queries.at(-1)).toBe('rollback');
});

it('rolls back object-coercion errors without publishing receipt or mutation success', async () => {
 const ids=[receiptId,'91111111-1111-4111-8111-111111111152'];
 state.records=ids.map(id=>({id,user_id:'user',deleted_at:null}));
 const response=await worker.fetch(new Request('http://localhost/api/v1/rpc/save_expenses_v3',{
   method:'POST',headers:{Prefer:'ntk-save-receipt=v1',Accept:'application/vnd.pgrst.object+json'},
   body:JSON.stringify({p_expenses:ids.map(id=>({id,amount:31000,categoryId:receiptId,date:'2026-12-21',timestamp:1,note:'QA'}))}),
 }),env);
 expect(response.status).toBe(406);
 expect(await response.json()).toEqual({code:'PGRST116',message:'Cannot coerce the result to a single JSON object',details:'The result contains 2 rows',hint:null});
 expect(response.headers.has('x-chitieu-save-receipt')).toBe(false);
 expect(response.headers.has('x-chitieu-mutation')).toBe(false);
 expect(state.queries.at(-1)).toBe('rollback');
 expect(state.queries).not.toContain('commit');
});
