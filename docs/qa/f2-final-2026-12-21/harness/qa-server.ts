// Ephemeral local-only QA harness; not shipped in the application.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { randomUUID, randomBytes } from 'node:crypto';
import { resolve, extname } from 'node:path';
import bcrypt from 'bcryptjs';
import { Client } from 'pg';
import worker from '/Users/teakay/Downloads/ỨNG DỤNG + EXTENSIONS/ChitieuNTK/worker/index.ts';

// Local-only instrumentation. No auth queries or fixture credentials are logged.
const nativeQuery = Client.prototype.query;
const faults = new WeakMap<object, {note:string; calls:number}>();
await writeFile('/private/tmp/chitieu-f2-final-20261221/query-trace.jsonl','');
Client.prototype.query = function(...args:any[]) {
 const sql=typeof args[0]==='string'?args[0]:'';
 if(typeof args.at(-1)==='function') return (nativeQuery as any).apply(this,args);
 const isRpc=sql.startsWith('select to_jsonb') && /public\.(save_expense|sync_offline_expense_draft)/.test(sql);
 if(isRpc) {
  const values=args[1]??[];
  const note=sql.includes('save_expenses_')?JSON.parse(values[0])?.[0]?.note:values[5];
  const old=faults.get(this);
  faults.set(this,{note:String(note??''),calls:(old?.calls??0)+1});
 }
 const fault=faults.get(this);
 let sent=args;
 const raise=(code:string)=>[`do $$begin raise exception using errcode='${code}',message='QA controlled failure';end$$`];
 if(isRpc && fault?.note==='F2FAULT:once' && fault.calls===1) sent=raise('40P01');
 if(isRpc && fault?.note==='F2FAULT:twice') sent=raise('40P01');
 if(isRpc && fault?.note==='F2FAULT:rollback-failure') sent=raise('P0001');
 if(sql.includes("current_setting('ntk.save_receipt_version'") && fault?.note==='F2FAULT:metadata-error') sent=raise('40P01');
 const selected=isRpc||sql.startsWith('begin')||sql==='commit'||sql==='rollback'||sql.includes('ntk.save_receipt_')||sql.includes("set_config('statement_timeout'");
 const trace:any={pid:(this as any).processID,sql,started:Date.now()};
 if(isRpc)trace.input=args[1];
 if(sql.includes("set_config('request.jwt.claims'"))trace.context={user:JSON.parse(args[1][0]).sub,requested:args[1][1]};
 if(sql.includes("set_config('statement_timeout'"))trace.timeout=args[1][0];
 const work=(nativeQuery as any).apply(this,sent);
 if(!selected)return work;
 return work.then(async(result:any)=>{
  trace.command=result.command;trace.finished=Date.now();
  if((sql==='commit'&&fault?.note==='F2FAULT:lost-commit-ack')||(sql==='rollback'&&fault?.note==='F2FAULT:rollback-failure')) {
   trace.injectedAckLoss=true;await appendFile('/private/tmp/chitieu-f2-final-20261221/query-trace.jsonl',JSON.stringify(trace)+'\n');
   throw Object.assign(new Error('QA lost acknowledgement'),{code:'ECONNRESET'});
  }
  await appendFile('/private/tmp/chitieu-f2-final-20261221/query-trace.jsonl',JSON.stringify(trace)+'\n');return result;
 },async(error:any)=>{trace.error=error.code??error.name;trace.finished=Date.now();await appendFile('/private/tmp/chitieu-f2-final-20261221/query-trace.jsonl',JSON.stringify(trace)+'\n');throw error;});
} as any;

const adminUrl='postgresql://postgres:ntk-local-qa-only@127.0.0.1:55469/postgres';
const db='ntk_browser_'+randomUUID().replaceAll('-','');
const dbURL=new URL(adminUrl); dbURL.pathname='/'+db;
const owner=new Client({connectionString:adminUrl}); await owner.connect(); await owner.query('create database '+db);
execFileSync(process.execPath,['--import','tsx','scripts/neon/setup.ts'],{env:{...process.env,NTK_TARGET_DATABASE_URL:dbURL.href},stdio:'inherit'});
const data=new Client({connectionString:dbURL.href}); await data.connect();
const roles=['qa_api_'+db.slice(-8),'qa_auth_'+db.slice(-8)];
const urls=[];
for(const [i,role] of roles.entries()) {
 const password=randomBytes(24).toString('hex');
 await owner.query(`create role ${role} login password '${password}'`);
 await owner.query(`grant ${i===0?'ntk_api':'ntk_auth'} to ${role}`);
 const url=new URL(dbURL); url.username=role;url.password=password;urls.push(url.href);
}
const users=[randomUUID(),randomUUID()]; const password='QA-isolated-2026';
for(const [i,id] of users.entries()) {
 await data.query('insert into public.app_users(id,email,name,"emailVerified","createdAt","updatedAt") values($1,$2,$3,true,now(),now())',[id,`qa-${i}@example.test`,'QA '+i]);
 await data.query(`insert into public.app_auth_accounts(id,"accountId","providerId","userId",password,"createdAt","updatedAt") values($1,$2::text,'credential',$2::text::uuid,$3,now(),now())`,[randomUUID(),id,await bcrypt.hash(password,10)]);
}
const root=resolve('dist');
const env={APP_URL:'http://127.0.0.1:19909',AUTH_SECRET:randomBytes(32).toString('hex'),MAINTENANCE_MODE:'off',APP_DB:{connectionString:urls[0]},AUTH_DB:{connectionString:urls[1]},ASSETS:{fetch:async(request:Request)=> {
 let path=resolve(root,'.'+decodeURIComponent(new URL(request.url).pathname));
 if(!path.startsWith(root+'/') || !extname(path)) path=root+'/index.html';
 try {const bytes=await readFile(path);const mime=({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'} as any)[extname(path)]||'application/octet-stream';return new Response(bytes,{headers:{'Content-Type':mime}});}catch{return new Response('Not found',{status:404});}
}}};
const server=createServer(async(req,res)=>{try{
 const chunks=[];for await(const chunk of req) chunks.push(chunk);
 const request=new Request(env.APP_URL+req.url,{method:req.method,headers:req.headers as any,...(!['GET','HEAD'].includes(req.method!)?{body:Buffer.concat(chunks)}:{})});
 const response=await worker.fetch(request,env as any);
 res.writeHead(response.status,{...Object.fromEntries(response.headers),'set-cookie':response.headers.getSetCookie()});res.end(Buffer.from(await response.arrayBuffer()));
}catch(e){console.error(e);res.writeHead(500);res.end('QA harness error');}});
await new Promise<void>(resolve=>server.listen(19909,'127.0.0.1',resolve));
await writeFile('/private/tmp/chitieu-f2-final-20261221/fixture.json',JSON.stringify({url:env.APP_URL,users,password,database:dbURL.href,appDatabase:urls[0],roles},null,2),{mode:0o600});
console.log('QA_READY http://127.0.0.1:19909');
async function cleanup(){server.close();await data.end();await owner.query('drop database '+db);for(const role of roles) await owner.query('drop role '+role);await owner.end();process.exit(0);}
process.on('SIGTERM',()=>void cleanup());process.on('SIGINT',()=>void cleanup());
