import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Client} from 'pg';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8'));
const db=new Client({connectionString:f.database});await db.connect();const results=[];
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}});
try{
 assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at).id;
 await db.query(`create function public.qa_f2_commit() returns trigger language plpgsql as $$begin if new.note like 'F2COMMIT:%' then raise exception using errcode=split_part(new.note,':',2),message='QA deferred commit failure';end if;return new;end$$;
 create constraint trigger zz_qa_f2_commit after insert on public.expenses deferrable initially deferred for each row execute function public.qa_f2_commit();
 create function public.qa_f2_budget() returns trigger language plpgsql as $$begin if new.note='F2BUDGET' then perform pg_sleep(9.5);raise exception using errcode='40P01',message='QA budget exhaustion';end if;return new;end$$;
 create trigger zz_qa_f2_budget before insert on public.expenses for each row execute function public.qa_f2_budget()`);
 const cases=[['F2FAULT:once',200,1,2,1],['F2FAULT:twice',500,0,2,0],['F2FAULT:metadata-error',500,0,1,0],['F2FAULT:rollback-failure',500,0,1,0],['F2FAULT:lost-commit-ack',500,1,1,1],['F2COMMIT:XX000',500,0,1,1],['F2COMMIT:40P01',500,0,1,1],['F2BUDGET',500,0,2,0]];
 for(const [note,status,rows,begins,commits] of cases){
  const id=randomUUID(),started=Date.now();
  const r=await api.post('/api/v1/rpc/save_expense_v3',{data:{p_expense_id:id,p_amount:42000,p_category_id:cat,p_date:new Date().toISOString().slice(0,10),p_timestamp:1,p_note:note,p_suggestion_proposal_id:null},headers:{Prefer:'ntk-save-receipt=v1'}});
  const elapsed=Date.now()-started,body=await r.json(),receipt=r.headers()['x-chitieu-save-receipt']??null;
  const all=(await readFile(new URL('query-trace.jsonl',dir),'utf8')).trim().split('\n').map(JSON.parse),pid=all.find(t=>t.input?.[0]===id).pid,traces=all.filter(t=>t.pid===pid);
  const actual=(await db.query('select count(*)::int as n from public.expenses where id=$1',[id])).rows[0].n;
  const result={note,status:r.status(),elapsed,body,receipt,actual,traces};results.push(result);await writeFile(new URL('fault-matrix.json',dir),JSON.stringify(results,null,2));
  assert.equal(r.status(),status);assert.equal(actual,rows);assert.equal(traces.filter(t=>t.sql.startsWith('begin')).length,begins);assert.equal(traces.filter(t=>t.sql==='commit').length,commits);
  if(status===500){assert.equal(receipt,null);assert.equal(r.headers()['x-chitieu-mutation'],undefined);assert.deepEqual(body,{code:'INTERNAL_ERROR',message:'INTERNAL_ERROR',details:null,hint:null});}
  else assert.deepEqual(JSON.parse(receipt).createdIds,[id]);
  const inputs=traces.filter(t=>t.input).map(t=>t.input);if(inputs.length>1)assert.deepEqual(inputs[0],inputs[1]);
  if(note==='F2BUDGET'){const timeouts=traces.filter(t=>t.timeout).map(t=>parseInt(t.timeout));assert.ok(timeouts.at(-1)<1000);assert.ok(traces.some(t=>t.error==='57014'));assert.ok(elapsed<12000);}
  console.log(JSON.stringify({note,status:r.status(),actual,begins,commits,elapsed}));
 }
}finally{await db.query('drop trigger if exists zz_qa_f2_commit on public.expenses;drop function if exists public.qa_f2_commit();drop trigger if exists zz_qa_f2_budget on public.expenses;drop function if exists public.qa_f2_budget()');await db.end();await api.dispose();}
