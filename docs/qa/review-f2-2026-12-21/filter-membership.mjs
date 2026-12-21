import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {request} from '/Users/teakay/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const dir=new URL('.',import.meta.url),f=JSON.parse(await readFile(new URL('fixture.json',dir),'utf8'));
const api=await request.newContext({baseURL:f.url,extraHTTPHeaders:{Origin:f.url}}),evidence=[];
const call=async(name,data)=>{const r=await api.post('/api/v1/rpc/'+name,{data});assert.equal(r.status(),200);return r.json();};
try{
 assert.equal((await api.post('/api/auth/sign-in/email',{data:{email:'qa-1@example.test',password:f.password}})).status(),200);
 const all=await(await api.get('/api/v1/expenses?deleted_at=is.null')).json(),ids=all.map(x=>x.id);assert.equal(all.length,3);
 const date=new Date().toISOString().slice(0,10),coffee=all.filter(x=>x.note.includes('coffee'));
 const categories=await(await api.get('/api/v1/categories')).json(),empty=categories.find(c=>!c.hidden_at&&!c.archived_at&&!all.some(e=>e.category_id===c.id));assert.ok(empty);
 for(const [label,extra,expected] of [['amount',{minAmount:41000,maxAmount:41000},all.filter(x=>Number(x.amount)===41000)],['search',{search:'coffee'},coffee],['empty-search',{search:'F2-no-matching-note'},[]],['empty-category',{categoryId:empty.id},[]]]){
  const filter={startDate:date,endDate:date,pendingIds:ids,...extra},expectedIds=expected.map(x=>x.id).sort(),total=expected.reduce((s,x)=>s+Number(x.amount),0);
  const page=await call('get_expense_report_page_v2',{p_filter:{...filter,timeBucket:'day'},p_sort:'newest',p_page:1,p_page_size:50});
  const summary=await call('get_expense_report_summary_v2',{p_filter:filter,p_time_bucket:'day'}),comparison=await call('get_expense_comparison_summary_v2',{p_current_filter:filter,p_comparison_filter:filter});
  assert.deepEqual(page.rows.map(x=>x.id).sort(),expectedIds);assert.equal(page.totalCount,expectedIds.length);
  for(const s of [page.summary,summary,comparison.current,comparison.comparison]){assert.equal(Number(s.totalAmount),total);assert.equal(s.transactionCount,expectedIds.length);assert.deepEqual([...s.includedPendingIds].sort(),expectedIds);}
  evidence.push({label,filter,expectedIds,pageIds:page.rows.map(x=>x.id),total,count:expectedIds.length,includedPendingIds:summary.includedPendingIds,savedPendingIds:summary.savedPendingIds});
 }
 await writeFile(new URL('filter-membership.json',dir),JSON.stringify(evidence,null,2));console.log(JSON.stringify({filteredMembershipCases:evidence.length,exactIdsAndTotalsMatch:true}));
}finally{await api.dispose();}
