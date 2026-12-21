import assert from 'node:assert/strict';import {chromium} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import {expect} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/test.mjs';
import {readFile,writeFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {Client} from 'pg';
const f=JSON.parse(await readFile(new URL('fixture.json',import.meta.url),'utf8'));const c=new Client({connectionString:f.database});await c.connect();await c.query("update public.app_feature_flags set enabled=true where key='category_suggestions_v3'");await c.end();
const browser=await chromium.launch({headless:true});const ctx=await browser.newContext({viewport:{width:1280,height:900}});const p=await ctx.newPage();const writes=[],errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith('/rpc/save_expense_v3'))writes.push(r.postDataJSON());});
try{
 assert.equal((await ctx.request.post(f.url+'/api/auth/sign-in/email',{headers:{Origin:f.url},data:{email:'qa-1@example.test',password:f.password}})).status(),200);
 await p.goto(f.url);await expect(p.getByRole('heading',{name:'Tổng quan chi tiêu',exact:true})).toBeVisible();await p.waitForLoadState('networkidle');
 const cat=(await(await ctx.request.get(f.url+'/api/v1/categories')).json()).find(x=>!x.hidden_at&&!x.archived_at),id=randomUUID(),date=new Date().toISOString().slice(0,10),note='clear while retry lookup pending';
 await p.evaluate(({uid,id,date,note,categoryId})=>sessionStorage.setItem('chi-tieu-ntk-tab-state-v1:'+uid+':dashboard',JSON.stringify({amountStr:'42000',note,date,quickSaveAttempt:{id,key:JSON.stringify([uid,42000,note,categoryId,date]),submitted:true}})),{uid:f.users[1],id,date,note,categoryId:cat.id});
 await p.reload();await p.waitForLoadState('networkidle');await p.getByLabel('Chọn danh mục',{exact:true}).selectOption(cat.id);
 let held;await p.route('**/api/v1/expenses?**',async route=>{
  if(new URL(route.request().url()).searchParams.get('id')!==`in.(${id})`){await route.continue();return;}
  const response=await route.fetch();assert.deepEqual(await response.json(),[]);held={route,response};
 });
 const save=p.getByRole('button',{name:'Lưu giao dịch',exact:true});await save.click();await expect.poll(()=>Boolean(held)).toBe(true);
 const amount=p.getByLabel('Số tiền chi tiêu',{exact:true});await amount.press('Control+Backspace');await expect(amount).toHaveValue('');
 const getState=()=>p.evaluate(uid=>JSON.parse(sessionStorage.getItem('chi-tieu-ntk-tab-state-v1:'+uid+':dashboard')),f.users[1]);
 assert.equal((await getState()).quickSaveAttempt,null);
 await amount.fill('42000');await p.getByLabel('Ghi chú (Tùy chọn)',{exact:true}).fill(note);const before=await getState();assert.equal(before.quickSaveAttempt,null);
 const posted=p.waitForResponse(r=>r.url().endsWith('/rpc/save_expense_v3')&&r.request().method()==='POST');await held.route.fulfill({response:held.response});await posted;await p.unroute('**/api/v1/expenses?**');await expect(save).toBeEnabled();
 const after=await getState();assert.equal(after.amountStr,'42000');assert.equal(after.quickSaveAttempt,null);assert.equal(writes.length,1);
 await p.screenshot({path:new URL('clear-entry-fixed.png',import.meta.url).pathname,fullPage:true});
 await save.click();await expect(amount).toHaveValue('');assert.equal(writes.length,2);assert.equal(new Set(writes.map(x=>x.p_expense_id)).size,2);
 const records=await(await ctx.request.get(f.url+'/api/v1/expenses?deleted_at=is.null')).json();assert.equal(records.length,2);assert.ok(records.some(x=>x.id===id));assert.equal(records.reduce((sum,x)=>sum+Number(x.amount),0),84000);
 const evidence={scenario:'Existing uncertain attempt; original GET returns []; user explicitly clears and enters a second identical transaction while GET is held',originalHttpResponseForwardedUnmodified:true,afterClearAttempt:null,afterNewInputAttempt:before.quickSaveAttempt,afterOldResponseAttempt:after.quickSaveAttempt,originalId:id,secondSaveClearedForm:true,totalPostCount:writes.length,activeTransactionCount:records.length,activeTotal:records.reduce((s,r)=>s+Number(r.amount),0),expectedTransactions:2,pageErrors:errors};
 await writeFile(new URL('clear-entry-fixed.json',import.meta.url),JSON.stringify(evidence,null,2));console.log('CLEAR_ENTRY_FIXED',JSON.stringify(evidence));
}finally{await browser.close();}
