import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import {signIn,signSummary,anomalies,userActivity,parseRange,collect} from '../web/audit.js';
import {client,statusOf} from '../web/graph.js';
import {demo,importRows,mergeRows,fetchFeature,protocolRows,sheets,readBatchCsv,isGlobalAdmin} from '../web/data.js';
import {safeCsv,flat,makeWorkbook,combined} from '../web/reports.js';
import {reportLocation} from '../lib/mail-report.mjs';
const date='2026-11-01T02:00:00Z';
const input=(code,country='JP',id='1')=>signIn({id,userPrincipalName:'example@monja.example',
  createdDateTime:date,location:{countryOrRegion:country},status:{errorCode:code}});
test('sign-in success, failure, unknown country and evidence remain distinct',()=>{
  const rows=[input(0),input(50126,'US','2'),input(50076,'','3'),input(null,'','4')];
  const summary=signSummary(rows)[0];
  assert.equal(summary.countryCount,2);
  assert.equal(summary.failure,2);
  assert.equal(summary.success,1);
  assert.deepEqual(rows.map(r=>r.reason),['success','credentials','additionalAuth','unknown']);
  assert.equal(signSummary(rows.filter(r=>r.result==='success')).length,0);
  assert.equal(anomalies(rows,{countries:['US'],failures:2})[0].flags,'outsideCountries, manyFailures');
});
test('inactive user evidence and timezone offsets',()=>{
  assert.equal(userActivity({signInActivity:null}).basis,'unrecorded');
  assert.equal(userActivity({signInActivity:{lastSignInDateTime:date}}).last,null);
  assert.equal(parseRange({from:'2026-11-01T11:00:00+09:00',to:'2026-11-01T12:00:00+09:00',now:Date.parse('2026-11-05')}).from,'2026-11-01T02:00:00.000Z');
  assert.throws(()=>parseRange({from:date,to:date}));
});
test('CSV Japanese and English import, deduplication, blanks, and protocols',()=>{
  const files=['\uFEFF日時,表示名,ユーザー名,国,エラー コード\n'+date+',監査者,x@example.test,JP,0',
    'Date,Display Name,User Principal Name,Country,Error Code\n'+date+',Auditor,x@example.test,JP,0'];
  const parsed=files.flatMap(text=>importRows('signins',Papa.parse(text,{header:true}).data));
  assert.equal(mergeRows('signins',parsed).length,1);
  assert.equal(importRows('mail',[{'Send Count':'','Receive Count':'1'}])[0].total,null);
  assert.equal(protocolRows([{client:'Authenticated SMTP',result:'success'}])[0].authentication,null);
  const portal=importRows('signins',[{'日付 (UTC)':'2026/11/01 02:00:00','ユーザー名':'x@example.test',
    'ユーザー':'Auditor','場所':'Quincy、Washington、US','サインインのエラー コード':'50053'}])[0];
  assert.deepEqual([portal.date,portal.country,portal.city,portal.code],['2026-11-01T02:00:00.000Z','US','Quincy',50053]);
});
test('Graph retry, pagination, origin allowlist, partial data, role and license errors',async()=>{
  let calls=0;
  const api=client('fake',{fetcher:async(url)=>{
    calls++;
    if(calls===1)return new Response(null,{status:429,headers:{'Retry-After':'0'}});
    if(url.search)return new Response(JSON.stringify({value:[{id:'2'}]}));
    return new Response(JSON.stringify({value:[{id:'1'}],'@odata.nextLink':'https://graph.microsoft.com/v1.0/users?skip=1'}));
  }});
  assert.deepEqual((await api.list('/users')).map(r=>r.id),['1','2']);
  assert.equal(calls,3);
  await assert.rejects(api.request('https://graph.microsoft.com.example.test/v1.0/users'));
  assert.equal(statusOf({status:403,code:'Authentication_RequestFromUnsupportedUserRole'}),'permission');
  assert.equal(statusOf({status:403,code:'LicenseRequired'}),'license');
  assert.equal(statusOf({errorCode:'consent_required'}),'consent');
  const outcome=await collect(()=>Promise.reject(Object.assign(new Error('network'),{rows:[{id:1}]})));
  assert.equal(outcome.status,'partial');
});
test('100, 1000 and 10000 user inventories retain every paginated ID',async()=>{
  for(const size of [100,1000,10000]){
    const api=client('fake',{fetcher:async(url)=>{
      const start=Number(url.searchParams.get('skip')||0);
      const end=Math.min(size,start+500);
      return new Response(JSON.stringify({value:Array.from({length:end-start},(_,i)=>({id:String(i+start)})),
        '@odata.nextLink':end<size?'https://graph.microsoft.com/v1.0/users?skip='+end:null}));
    }});
    const outcome=await fetchFeature('inactive',api,{});
    assert.equal(outcome.rows.length,size);
    assert.equal(new Set(outcome.rows.map(r=>r.id)).size,size);
  }
});
test('Excel sheet names, headers, filters, frozen rows and formula safety',async()=>{
  assert.equal(safeCsv(' \t=HYPERLINK("bad")'),"' \t=HYPERLINK(\"bad\")");
  assert.deepEqual(flat({name:'x',linkUrl:null,sharingUrl:'secret'}),{name:'x'});
  const data=demo();data.signins.rows[0].name='=2+2';
  const tables=combined(data,()=>({tenantId:'demo'}),x=>x);
  const buffer=await makeWorkbook(tables,undefined,ExcelJS);
  const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(buffer);
  assert.deepEqual(loaded.worksheets.map(s=>s.name),sheets);
  assert.ok(loaded.getWorksheet('SignInDetails').autoFilter);
  assert.equal(loaded.getWorksheet('SignInDetails').views[0].ySplit,1);
  const row=loaded.getWorksheet('SignInDetails').getRow(2);
  assert.ok(row.values.includes('=2+2'));
});
test('allow only Microsoft report download URLs',()=>{
  assert.equal(reportLocation('https://reports.office.com/data/download/demo').hostname,'reports.office.com');
  for(const url of ['http://reports.office.com/data/download/x','https://reports.office.com.invalid/data/download/x','https://reports.office.com/other','https://u:p@reports.office.com/data/download/x'])assert.throws(()=>reportLocation(url));
});
test('recursive sharing retains findings and failures without exposing secret links',async()=>{
  const paths=[];
  const api={
    request:async()=>({id:'root',name:'Root',folder:{}}),
    list:async path=>{
      paths.push(path);
      if(path.includes('/children'))return [{id:'child',name:'File'}];
      if(path.includes('child'))throw Object.assign(new Error('Forbidden'),{status:403});
      return [{id:'permission',link:{scope:'anonymous',webUrl:'https://secret.invalid'},expirationDateTime:null,roles:['read']}];
    }
  };
  const outcome=await fetchFeature('sharing',api,{input:{driveId:'drive',itemId:'root',recursive:true},signal:new AbortController().signal,progress:()=>{}});
  assert.equal(outcome.status,'partial');
  assert.equal(outcome.rows[0].expiryState,'noExpiry');
  assert.equal(outcome.rows[1].scanStatus,'permissionError');
  assert.equal(JSON.stringify(outcome).includes('secret.invalid'),false);
  assert.equal(paths.length,3);
});
test('PIM license failure stays independent of directory audit',async()=>{
  const blocked={list:async()=>{throw Object.assign(new Error('No license'),{status:403,code:'LicenseRequired'});}};
  const permitted={list:async()=>[{id:'role',principalId:'person'}]};
  assert.equal((await fetchFeature('pimEligible',blocked,{})).status,'license');
  assert.equal((await fetchFeature('roles',permitted,{})).rows[0].principalId,'person');
});
test('PIM instances fall back to assignments without expansions and distinguish empty results',async()=>{
  const requests=[];
  const api={list:async path=>{
    requests.push(path);
    if(path.includes('?'))throw Object.assign(new Error('Expand unavailable'),{status:400});
    return path.endsWith('roleAssignmentScheduleInstances')?
      [{id:'active',principalId:'admin',assignmentType:'Activated',startDateTime:date}]:
      [{id:'eligible',principal:{id:'admin'}}];
  }};
  const active=await fetchFeature('pimActive',api,{});
  const eligible=await fetchFeature('pimEligible',api,{});
  assert.equal(requests.length,6);
  assert.equal(active.rows[0].assignment,'Activated');
  assert.equal(active.rows[0].first,new Date(date).toISOString());
  assert.equal(eligible.rows[0].assignment,'Eligible');
  assert.equal(eligible.rows[0].principalId,'admin');
  const empty=await fetchFeature('pimEligible',{list:async()=>[]},{});
  assert.equal(empty.status,'ok');
  assert.equal(empty.rows.length,0);
});
test('PIM diagnoses Graph errors wrapped in HTTP 400 UnknownError without exposing messages',async()=>{
  const requestId='11111111-1111-4111-8111-111111111111';
  for(const [code,status] of [['DenyAppAccessPermissions','permission'],['TenantNotLicensed','license']]){
    let calls=0;
    const api=client('fake',{fetcher:async()=>{
      calls++;
      return new Response(JSON.stringify({error:{code:'UnknownError',
        message:JSON.stringify({errorCode:code,message:'private@example.test'}),
        innerError:{'request-id':requestId}
      }}),{status:400});
    }});
    const result=await fetchFeature('pimEligible',api,{});
    assert.equal(result.status,status);
    assert.equal(result.diagnostic,'HTTP 400 · '+code+' · Request ID '+requestId);
    assert.doesNotMatch(JSON.stringify(result),/private@example/);
    assert.equal(calls,1);
  }
});
test('directory roles retain assignments when expansion or definition lookup fails',async()=>{
  const globalId='62e90394-69f5-4237-9190-012177145e10';
  const paths=[];
  const fallback={list:async path=>{
    paths.push(decodeURIComponent(path));
    if(path.includes('%24expand'))throw Object.assign(new Error('Unsupported expand'),{status:400});
    if(path.endsWith('/roleDefinitions'))throw Object.assign(new Error('Denied'),{status:403,code:'Authorization_RequestDenied'});
    return [{id:'assignment',principalId:'principal',roleDefinitionId:globalId.toUpperCase()}];
  }};
  const partial=await fetchFeature('roles',fallback,{});
  assert.equal(paths.length,3);
  assert.equal(partial.status,'partial');
  assert.equal(partial.rows[0].principalId,'principal');
  assert.equal(isGlobalAdmin(partial.rows[0]),true);
  assert.equal(partial.diagnostic,'HTTP 403 · Authorization_RequestDenied');
  const resolved=await fetchFeature('roles',{list:async path=>path.endsWith('/roleDefinitions')
    ?[{id:'stable-id',templateId:globalId,displayName:'Global Administrator'}]
    :[{id:'assignment',roleDefinitionId:'stable-id',principal:{id:'principal',displayName:'Test Administrator'}}]},{});
  assert.equal(resolved.rows[0].name,'Test Administrator');
  assert.equal(resolved.rows[0].principalId,'principal');
  assert.equal(isGlobalAdmin(resolved.rows[0]),true);
});
test('batch folder routes PowerShell CSVs and rejects any mismatched tenant',async()=>{
  const tenant='00000000-0000-4000-8000-000000000000';
  const file=(path,text)=>({webkitRelativePath:'csv-run/'+path,size:text.length,lastModified:Date.parse(date),text:async()=>text});
  const status=file('collection-status.csv','TenantId,Service,Status\n'+tenant+',exchange,Completed\n'+tenant+',sharepoint,Partial');
  const forwarding=file('exchange/forwarding.csv','');
  const legacy=file('exchange/legacy.csv','TenantId,upn,smtpEnabled\n'+tenant+',user@example.test,True');
  const site=file('sharepoint/sites.csv','TenantId,name,sharingCapability\n'+tenant+',Example,Disabled');
  const outcome=await readBatchCsv([status,forwarding,legacy,site],tenant,Papa.parse);
  assert.deepEqual(Object.keys(outcome),['forwarding','legacy','sites']);
  assert.equal(outcome.forwarding.rows.length,0);
  assert.equal(outcome.legacy.scope,'batchConfigScope');
  assert.equal(outcome.legacy.rows[0].smtpEnabled,true);
  assert.equal(outcome.legacy.time,new Date(date).toISOString());
  assert.equal(outcome.sites.error,'partial');
  await assert.rejects(readBatchCsv([status,legacy], '11111111-1111-4111-8111-111111111111',Papa.parse));
  await assert.rejects(readBatchCsv([status,legacy,file('sharepoint/sites.csv','TenantId,name\nwrong,Example')],tenant,Papa.parse));
});
