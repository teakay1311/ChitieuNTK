import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { verifyAppSchema } from './schema-preflight.mjs';
export async function rehearseConcurrency(owner: Client, connectionString: string) {
  const uid='b1111111-1111-4111-8111-111111111111';
  const cat='b1111111-1111-4111-8111-111111111101';
  const id='b1111111-1111-4111-8111-111111111151';
  const begin=async (c: Client) => { await c.query('begin; set local role authenticated');
    await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid})]); };
  await owner.query(`insert into public.app_users(id,email,name,"emailVerified","createdAt","updatedAt") values ($1,'race@example.test','QA',true,now(),now())`,[uid]);
  await owner.query('insert into public.profiles(id) values($1)',[uid]);
  await owner.query("update public.category_suggestion_model_state set status='ready' where user_id=$1",[uid]);
  await owner.query("insert into public.categories(id,user_id,name,icon,color) values($1,$2,'Race','Utensils','#ff0000')",[cat,uid]);
  const a=new Client({connectionString}), b=new Client({connectionString});
  await a.connect(); await b.connect();
  const bPid=(await b.query('select pg_backend_pid() as pid')).rows[0].pid;
  const save=(c:Client, expenseId=id) => c.query('select public.save_expense_v3($1,100,$2,current_date,1,$3,null)',[expenseId,cat,'race coffee']);
  const waitBlocked=async () => {
    for(let i=0;i<100;i++) {
      const {rows}=await owner.query('select cardinality(pg_blocking_pids($1))>0 as blocked',[bPid]);
      if(rows[0].blocked) return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    throw Error('Expected the second session to wait on the shared lock');
  };
  try {
    await begin(a); await begin(b);
    await save(a);
    const discard=b.query('select public.discard_offline_expense_draft($1)',[id]);
    await waitBlocked(); await a.query('commit'); await discard; await b.query('commit');
    assert.ok((await owner.query('select deleted_at from public.expenses where id=$1',[id])).rows[0].deleted_at);
    await begin(a); await begin(b);
    const cancelled='b1111111-1111-4111-8111-111111111152';
    await a.query('select public.discard_offline_expense_draft($1)',[cancelled]);
    // Attach rejection handling before releasing the blocker.
    const retry=save(b,cancelled).then(()=>null,error=>error);
    await waitBlocked(); await a.query('commit');
    assert.equal((await retry)?.message,'EXPENSE_CANCELLED'); await b.query('rollback');
    assert.equal((await owner.query('select count(*)::int as n from public.expenses where id=$1',[cancelled])).rows[0].n,0);
    // Competing identical V2/V3 saves produce one expense and one learning observation.
    const duplicate='b1111111-1111-4111-8111-111111111153';
    await begin(a); await begin(b); await save(a,duplicate);
    const same=b.query('select public.save_expense_v2($1,100,$2,current_date,2,$3,null)',[duplicate,cat,'race coffee']);
    await waitBlocked(); await a.query('commit'); await same; await b.query('commit');
    assert.equal((await owner.query('select count(*)::int as n from public.category_suggestion_feedback where expense_id=$1',[duplicate])).rows[0].n,1);
    assert.ok((await owner.query('select bool_and(observation_count=1) as valid from public.category_suggestion_signal_stats where user_id=$1',[uid])).rows[0].valid);
    // The existing standard INSERT path shares the same barrier as discard.
    const direct='b1111111-1111-4111-8111-111111111155';
    await begin(a); await begin(b);
    await a.query('select public.discard_offline_expense_draft($1)',[direct]);
    const standard=b.query("insert into public.expenses(id,user_id,category_id,amount,date,timestamp,note) values($1,$2,$3,10,current_date,1,'standard')",[direct,uid,cat]).then(()=>null,error=>error);
    await waitBlocked(); await a.query('commit');
    assert.equal((await standard)?.message,'EXPENSE_CANCELLED'); await b.query('rollback');
    // Delete of a proposed category commits while save waits at KEY SHARE.
    const top='b1111111-1111-4111-8111-111111111102';
    const proposal='b1111111-1111-4111-8111-111111111181';
    await owner.query("insert into public.categories(id,user_id,name,icon,color) values($1,$2,'Proposed','Utensils','#ff0000')",[top,uid]);
    await owner.query(`insert into public.category_suggestion_proposals(id,user_id,normalized_note_fingerprint,candidates,confidence,expires_at)
      values($1,$2,public.category_suggestion_v2_key($2,'proposal',public.category_suggestion_v2_normalize('proposal coffee')),$3,'high',now()+interval '15 minutes')`,
      [proposal,uid,JSON.stringify([{categoryId:top,source:'catalog'}])]);
    await begin(a); await begin(b);
    await a.query('delete from public.categories where id=$1',[top]);
    const outcome=b.query('select public.save_expense_v3($1,100,$2,current_date,3,$3,$4)',
      ['b1111111-1111-4111-8111-111111111154',cat,'proposal coffee',proposal]);
    await waitBlocked(); await a.query('commit'); await outcome; await b.query('commit');
    assert.equal((await owner.query("select count(*)::int as n from public.category_suggestion_outcomes where expense_id='b1111111-1111-4111-8111-111111111154'")).rows[0].n,0);
    assert.equal((await owner.query("select count(*)::int as n from public.expenses where id='b1111111-1111-4111-8111-111111111154'")).rows[0].n,1);

    // Two hidden sources carry the same intent; only one active target may acquire it.
    await owner.query(`insert into public.categories(id,user_id,name,icon,color,suggestion_intent,hidden_at) values
      ('b1111111-1111-4111-8111-111111111103',$1,'Source1','Utensils','#ff0000','food_drink',now()),
      ('b1111111-1111-4111-8111-111111111104',$1,'Source2','Utensils','#ff0000','food_drink',now()),
      ('b1111111-1111-4111-8111-111111111105',$1,'Target1','Utensils','#ff0000',null,null),
      ('b1111111-1111-4111-8111-111111111106',$1,'Target2','Utensils','#ff0000',null,null)`,[uid]);
    await begin(a); await begin(b);
    await a.query("select public.merge_category('b1111111-1111-4111-8111-111111111103','b1111111-1111-4111-8111-111111111105')");
    const merge=b.query("select public.merge_category('b1111111-1111-4111-8111-111111111104','b1111111-1111-4111-8111-111111111106')");
    await waitBlocked(); await a.query('commit'); await merge; await b.query('commit');
    assert.equal((await owner.query("select count(*)::int as n from public.categories where user_id=$1 and suggestion_intent='food_drink' and hidden_at is null and archived_at is null and merged_into_category_id is null",[uid])).rows[0].n,1);
  } finally { await a.query('rollback'); await b.query('rollback'); await a.end(); await b.end(); }

  // Exercise the deployed old page/status definitions, then the additive upgrade.
  const initial=await readFile(new URL('../../db/migrations/20260820000000_initial_schema_suggestion_v3.sql',import.meta.url),'utf8');
  const definition=(name:string) => initial.match(new RegExp(`create or replace function public\\.${name}\\([^$]+\\$\\$[\\s\\S]*?\\$\\$;`,'i'))?.[0];
  const oldPage=definition('get_expense_report_page_v2');
  assert.ok(oldPage); await owner.query(oldPage);
  await assert.rejects(verifyAppSchema(owner,new URL(connectionString).pathname.slice(1),'postgres'),/get_expense_report_page_v2/);
  await owner.query('begin read only; set local role authenticated');
  await owner.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid})]);
  const filter={startDate:'2000-01-01',endDate:'2099-12-31',timeBucket:'day'};
  const old=await owner.query("select public.get_expense_report_page_v2($1,'newest',1,50) as data",[filter]);
  assert.equal(old.rows[0].data.summary,undefined);
  await owner.query('rollback');
  await owner.query(await readFile(new URL('../../db/migrations/20261221000000_report_contract_validation.sql',import.meta.url),'utf8'));
  await owner.query(definition('get_category_suggestion_status_v3')!);
  await owner.query('begin read only; set local role authenticated');
  await owner.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid})]);
  await assert.rejects(owner.query('select public.get_category_suggestion_status_v3()'),(error:any)=>error.code==='25006');
  await owner.query('rollback');
  await owner.query(await readFile(new URL('../../db/migrations/20261221010000_read_only_suggestion_status.sql',import.meta.url),'utf8'));
  await verifyAppSchema(owner,new URL(connectionString).pathname.slice(1),'postgres');
  await begin(owner);
  const upgraded=await owner.query("select public.get_expense_report_page_v2($1,'newest',1,50) as data",[filter]);
  assert.ok(upgraded.rows[0].data.summary);
  await owner.query('rollback');
  console.log('T01/T07/T08 concurrency and old-schema upgrade passed: save/discard both orders, V2/V3 duplicate, standard INSERT cancel barrier, concurrent category deletion and intent merges, old page preflight rejection, summary restored, old writing status rejected in READ ONLY.');
}
