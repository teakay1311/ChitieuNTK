import assert from 'node:assert/strict';import {readFile,writeFile} from 'node:fs/promises';import {Client} from 'pg';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8')),owner=new Client({connectionString:f.database});await owner.connect();
const results=[];
const settings=async(label)=>{const c=new Client({connectionString:f.appDatabase});await c.connect();try{
 await c.query('begin;set local role authenticated');await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:f.users[0]})]);
 const {rows:[s]}=await c.query(`select session_user,current_user,current_setting('server_version') as server_version,current_setting('transaction_isolation') as isolation,
 current_setting('deadlock_timeout') as deadlock_timeout,current_setting('lock_timeout') as lock_timeout,current_setting('statement_timeout') as statement_timeout,
 extract(epoch from current_setting('deadlock_timeout')::interval)*1000 as deadlock_ms,
 extract(epoch from current_setting('lock_timeout')::interval)*1000 as lock_ms`);
 const compatible=Number(s.deadlock_ms)<10000&&!(Number(s.lock_ms)>0&&Number(s.lock_ms)<=Number(s.deadlock_ms));results.push({label,...s,compatible});return compatible;
 }finally{await c.query('rollback');await c.end();}};
try{
 assert.equal(await settings('effective restricted runtime login'),true);
 await owner.query(`alter role ${f.roles[0]} set deadlock_timeout='10s'`);assert.equal(await settings('QA-only incompatible deadlock timeout'),false);
 await owner.query(`alter role ${f.roles[0]} reset deadlock_timeout;alter role ${f.roles[0]} set lock_timeout='500ms'`);assert.equal(await settings('QA-only lock timeout precedes deadlock'),false);
 await owner.query(`alter role ${f.roles[0]} reset lock_timeout`);assert.equal(await settings('QA settings restored'),true);
 // Transaction-local GUCs disappear on both commit and rollback, on the same and another connection.
 const a=new Client({connectionString:f.appDatabase}),b=new Client({connectionString:f.appDatabase});await a.connect();await b.connect();
 try{for(const end of ['commit','rollback']){
  await a.query('begin');await a.query("select set_config('ntk.save_receipt_version','1',true),set_config('ntk.save_receipt_created_ids','[\"qa\"]',true)");await a.query(end);
  for(const c of [a,b]){const {rows:[r]}=await c.query("select nullif(current_setting('ntk.save_receipt_version',true),'') as version,nullif(current_setting('ntk.save_receipt_created_ids',true),'') as ids");assert.deepEqual(r,{version:null,ids:null});}
 }}finally{await a.end();await b.end();}
 await writeFile(new URL('runtime-settings.json',dir),JSON.stringify({settings:results,gucCommitRollbackConnectionIsolation:true},null,2));console.log(JSON.stringify({runtimeRole:true,compatible:true,negativeConfigRejected:2,gucIsolation:true}));
}finally{await owner.query(`alter role ${f.roles[0]} reset deadlock_timeout;alter role ${f.roles[0]} reset lock_timeout`);await owner.end();}
