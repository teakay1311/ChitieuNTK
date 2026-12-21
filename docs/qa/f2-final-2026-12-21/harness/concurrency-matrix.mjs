import assert from 'node:assert/strict';import {readFile,writeFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {Client} from 'pg';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8')),db=new Client({connectionString:f.database});await db.connect();
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}}),results=[];
try{assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-0@example.test',password:f.password}})).status(),200);
 const cat=(await(await api.get('/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at).id;
 await db.query(`create function public.qa_f2_reverse() returns trigger language plpgsql as $$begin if new.note like 'F2REVERSE%' then perform pg_sleep(0.75);end if;return new;end$$;create trigger zz_qa_f2_reverse after insert on public.expenses for each row execute function public.qa_f2_reverse()`);
 for(const [v,other] of (process.argv[2]==='cross'?[[2,3]]:[[2,2],[3,3]]))for(const receipt of [false,true]){
  const items=[0,1].map(i=>({id:randomUUID(),amount:42000,categoryId:cat,date:new Date().toISOString().slice(0,10),timestamp:1,note:'F2REVERSE '+randomUUID()+' '+i}));
  const send=async(rows,version)=>{const r=await api.post('/api/v1/rpc/save_expenses_v'+version,{data:{p_expenses:rows},headers:receipt?{Prefer:'ntk-save-receipt=v1'}:{}});return {status:r.status(),body:await r.json(),receipt:r.headers()['x-chitieu-save-receipt']??null};};
  const responses=await Promise.all([send(items,v),send([...items].reverse(),other)]);
  const all=(await readFile(new URL('query-trace.jsonl',dir),'utf8')).trim().split('\n').map(JSON.parse),pids=all.filter(t=>t.input?.[0]&&String(t.input[0]).includes(items[0].id)).map(t=>t.pid),traces=all.filter(t=>pids.includes(t.pid));
  const committed=(await db.query('select id from public.expenses where id=any($1::uuid[])',[items.map(x=>x.id)])).rows;
  results.push({v,other,receipt,responses,committed,traces});await writeFile(new URL(process.argv[2]==='cross'?'concurrency-cross.json':'concurrency-matrix.json',dir),JSON.stringify(results,null,2));
  assert.ok(responses.every(r=>r.status===200));assert.equal(committed.length,2);assert.ok(traces.some(t=>t.error==='40P01'));
  if(receipt)assert.deepEqual(responses.map(r=>JSON.parse(r.receipt).createdIds.length).sort(),[0,2]);else assert.ok(responses.every(r=>r.receipt===null));
  console.log(JSON.stringify({v,receipt,statuses:responses.map(x=>x.status),rows:committed.length,realDeadlocks:traces.filter(t=>t.error==='40P01').length}));
 }
}finally{await db.query('drop trigger if exists zz_qa_f2_reverse on public.expenses;drop function if exists public.qa_f2_reverse()');await db.end();await api.dispose();}
