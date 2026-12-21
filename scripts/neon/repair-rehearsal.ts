import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Client } from 'pg';
import { verifyAppSchema } from './schema-preflight.mjs';

// Receives only the disposable database created by test-db.ts.
export async function rehearseRepair(client: Client, connectionString: string) {
  const { Client: PgClient } = await import('pg');
  const repair = await readFile(new URL('../../db/maintenance/repair_suggestion_stats.sql', import.meta.url), 'utf8');
  const uid='a1111111-1111-4111-8111-111111111111';
  const other='a2222222-2222-4222-8222-222222222222';
  const cat='a1111111-1111-4111-8111-111111111101';
  await verifyAppSchema(client, new URL(connectionString).pathname.slice(1), 'postgres');
  await client.query('begin');
  await client.query(`alter function public.get_expense_report_page_v2(jsonb,text,integer,integer) strict`);
  await assert.rejects(verifyAppSchema(client, new URL(connectionString).pathname.slice(1),'postgres'), /CALLED ON NULL INPUT/);
  await client.query('rollback');
  await client.query(`insert into public.app_users(id,email,name,"emailVerified","createdAt","updatedAt") values
    ($1,'repair-a@example.test','QA',true,now(),now()),($2,'repair-b@example.test','QA',true,now(),now());`,[uid,other]);
  await client.query('insert into public.profiles(id) values($1),($2)',[uid,other]);
  await client.query(`update public.category_suggestion_model_state set status='ready',updated_at='2030-01-01' where user_id=$1`,[uid]);
  await client.query(`insert into public.categories(id,user_id,name,icon,color) values($1,$2,'Repair','Utensils','#ff0000')`,[cat,uid]);
  await client.query(`insert into public.expenses(id,user_id,category_id,amount,date,timestamp,note) values
    ('a1111111-1111-4111-8111-111111111151',$1,$2,100,current_date,1,'coffee'),
    ('a1111111-1111-4111-8111-111111111152',$1,$2,200,current_date-10000,2,'coffee'),
    ('a1111111-1111-4111-8111-111111111153',$1,$2,300,current_date-180,3,'train office'),
    ('a1111111-1111-4111-8111-111111111154',$1,$2,400,current_date-3600,4,'tiny')`,[uid,cat]);
  await client.query('begin read only; set local role authenticated');
  await client.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:other})]);
  const status=await client.query('select public.get_category_suggestion_status_v3() as data');
  assert.equal(status.rows[0].data.status,'uninitialized');
  await client.query('rollback');
  await client.query('delete from public.category_suggestion_model_state where user_id=$1',[other]);
  await client.query('begin read only; set local role authenticated');
  await client.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:other})]);
  assert.equal((await client.query('select public.get_category_suggestion_status_v3() as data')).rows[0].data.status,'uninitialized');
  await client.query('rollback');
  await assert.rejects(client.query(repair), /VERIFIED_FREEZE/);
  await client.query('rollback');
  await client.query("set chitieu.maintenance_verified='on'; set chitieu.backup_verified='on'");
  // A weight-only difference must not trigger rebuilding or a new revision.
  await client.query('update public.category_suggestion_signal_stats set weighted_count=0,last_expense_date=current_date-10000 where user_id=$1',[uid]);
  const snapshot=async () => (await client.query(`select jsonb_build_object(
    'feedback',(select jsonb_agg(to_jsonb(t) order by expense_id) from public.category_suggestion_feedback t),
    'stats',(select jsonb_agg(to_jsonb(t) order by user_id,category_id,signal_kind,signal_key) from public.category_suggestion_signal_stats t),
    'model',(select jsonb_agg(to_jsonb(t) order by user_id) from public.category_suggestion_model_state t),
    'expenses',(select jsonb_agg(to_jsonb(t) order by id) from public.expenses t)) as data`)).rows[0].data;
  const healthy=await snapshot();
  await client.query(repair);
  assert.deepEqual(await snapshot(),healthy);
  await client.query('update public.category_suggestion_signal_stats set observation_count=9 where user_id=$1',[uid]);
  await client.query("update public.category_suggestion_feedback set expense_date=current_date-3 where expense_id='a1111111-1111-4111-8111-111111111151'");
  await client.query("insert into public.category_suggestion_signal_stats(user_id,category_id,signal_kind,signal_key,observation_count,weighted_count,as_of,last_expense_date) values($1,$2,'token',repeat('a',64),1,1,now(),current_date)",[uid,cat]);
  const broken=await snapshot();
  // A failed repair rolls back every derived write and leaves original records intact.
  const forcedFailure=repair.replace("if clock_timestamp()-started>interval '60 seconds'",'if true');
  await assert.rejects(client.query(forcedFailure), /REPAIR_TOTAL_TIMEOUT/);
  await client.query('rollback');
  assert.deepEqual(await snapshot(),broken);
  await client.query(repair);
  const fixed=await snapshot();
  assert.deepEqual(fixed.expenses,broken.expenses);
  const rows=await client.query('select * from public.category_suggestion_signal_stats where user_id=$1',[uid]);
  assert.equal(rows.rows.length,6);
  const coffee=rows.rows.find(row=>row.observation_count===2);
  assert.ok(coffee);
  assert.equal(Number(coffee.weighted_count),1);
  assert.equal(rows.rows.filter(row=>Number(row.weighted_count)===0.5).length,4); // 180-day half-life, whole/bigram/tokens.
  assert.equal(rows.rows.filter(row=>Number(row.weighted_count)===0.00000095).length,1); // 10,000-day observation rounds to zero but counts.
  assert.equal(rows.rows[0].as_of.getTime(),rows.rows[0].updated_at.getTime());
  assert.ok(fixed.model[0].updated_at !== broken.model[0].updated_at);
  await client.query(repair);
  assert.deepEqual(await snapshot(),fixed);

  // Real lock timeout at the configured 10 seconds; never terminate the blocker.
  const blocker=new PgClient({connectionString}); await blocker.connect();
  const clientPid=(await client.query('select pg_backend_pid() as pid')).rows[0].pid;
  try {
    await blocker.query('begin; lock table public.profiles in row exclusive mode');
    await assert.rejects(client.query(repair), (error: any) => error.code==='55P03');
    await client.query('rollback');
    assert.deepEqual(await snapshot(),fixed);
    await blocker.query('rollback');
    await blocker.query("set deadlock_timeout='30s'; begin; lock table public.categories in row exclusive mode");
    await client.query("set deadlock_timeout='100ms'");
    const deadlock=client.query(repair).then(()=>null,error=>error);
    for(let i=0;i<100;i++) {
      const {rows}=await blocker.query("select count(*)::int as n from pg_locks where pid=$1 and relation='public.profiles'::regclass and mode='ShareRowExclusiveLock' and granted",[clientPid]);
      if(rows[0].n) break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    const release=blocker.query('lock table public.profiles in row exclusive mode');
    assert.equal((await deadlock)?.code,'40P01');
    await client.query('rollback'); await release; await blocker.query('rollback');
    assert.deepEqual(await snapshot(),fixed);
  } finally { await blocker.query('rollback'); await blocker.end(); }
  console.log('T08/T14 repair rehearsal passed: read-only status, preflight, freeze guard, weight-only no-op, count recovery, fixed-time oracle, rollback, repeat no-op, 10s lock timeout, deadlock rollback.');
}
