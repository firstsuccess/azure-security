import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

const exe=process.argv[2]||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url=process.argv[3]||'http://localhost:4387/';
const profile=await mkdtemp(join(tmpdir(),'monja-browser-'));
const chrome=spawn(exe,['--headless','--disable-gpu','--disable-background-networking','--no-first-run',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
const deadline=Date.now()+18000;
let socket;
try{
  let port;
  while(!port&&Date.now()<deadline){
    port=(await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>'' )).split('\n')[0];
    if(!port)await wait(150);
  }
  assert.ok(port,'Chrome debug port');
  const tabs=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
  socket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  let counter=0;
  const pending=new Map();
  const events=new Map();
  socket.addEventListener('message',({data})=>{
    const message=JSON.parse(data);
    pending.get(message.id)?.(message);
    events.get(message.method)?.(message.params);
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++counter;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error(method+' timed out'));},4000);
    pending.set(id,message=>{clearTimeout(timer);pending.delete(id);message.error?reject(new Error(message.error.message)):resolve(message.result);});
    socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const response=await call('Runtime.evaluate',{expression,returnByValue:true});
    return response.result.value;
  };
  async function until(expression){
    while(Date.now()<deadline){
      if(await evaluate(expression))return;
      await wait(120);
    }
    assert.fail(expression);
  }
  await call('Page.navigate',{url});
  await until('document.querySelectorAll(".card").length === 19');
  await evaluate('[...document.querySelectorAll("button")].find(x=>x.textContent==="デモを表示").click()');
  await until('document.querySelector(".demo").textContent==="DEMO"');
  await evaluate('document.querySelector(".card").click()');
  await until('location.hash.includes("multiSuccess") && document.querySelectorAll("tbody tr").length===1');
  await evaluate('document.querySelector("tbody details").open=true');
  await until('document.querySelectorAll("tbody details details").length>=2');
  await evaluate('document.getElementById("language").value="en"; document.getElementById("language").dispatchEvent(new Event("change"))');
  await until('document.querySelector("h1").textContent==="Sign-in analysis"');
  await evaluate('document.getElementById("login").click()');
  await until('!document.querySelector(".demo") && document.querySelectorAll("tbody tr").length===0');
  const id='00000000-0000-4000-8000-000000000000';
  await evaluate('location.hash="settings"');
  await until('document.querySelector("h1").textContent==="Connections & permissions"');
  await evaluate('document.querySelector("main input").value="'+id+'"; [...document.querySelectorAll("button")].find(x=>x.textContent==="Start CSV audit").click()');
  await evaluate('location.hash="signins"');
  await until('!!document.querySelector("main input[type=file]")');
  async function importFile(tenant){
    const expression=()=>{
      const file=document.querySelector('main input[type=file]');
      const parent=file.closest('.bar');
      parent.querySelectorAll('input[type=text]')[1].value='REPLACE_USER';
      const csv='TenantId,Date,User Principal Name,Country,Error Code\nREPLACE_TENANT,2026-11-28T00:00:00Z,audit@monja.example,JP,0\nREPLACE_TENANT,2026-11-28T01:00:00Z,audit@monja.example,SG,0';
      const transfer=new DataTransfer();
      transfer.items.add(new File([csv],'test.csv',{type:'text/csv'}));
      file.files=transfer.files;
      file.dispatchEvent(new Event('change',{bubbles:true}));
    };
    await evaluate('('+String(expression).replace('REPLACE_USER',id).replaceAll('REPLACE_TENANT',tenant)+')()');
  }
  await importFile('11111111-1111-4111-8111-111111111111');
  await until('document.getElementById("announcement").textContent.includes("does not match the current audit tenant")');
  assert.equal(await evaluate('document.querySelectorAll("tbody tr").length'),0);
  await importFile(id);
  await until('document.querySelectorAll("tbody tr").length===1');
  await evaluate('location.hash="dashboard"');
  await until('!!document.querySelector("main details[open] input[webkitdirectory]")');
  const attachBatch=()=>{
    const input=document.querySelector('input[webkitdirectory]');
    const tenant='REPLACE_TENANT';
    const entries=[
      ['collection-status.csv','TenantId,Service,Status\n'+tenant+',exchange,Completed\n'+tenant+',sharepoint,Completed'],
      ['exchange/forwarding.csv','TenantId,sourceAddress,destination,direction,route,enabled\n'+tenant+',user@example.test,external@example.org,external,mailbox,true'],
      ['exchange/legacy.csv','TenantId,upn,smtpEnabled\n'+tenant+',user@example.test,true'],
      ['sharepoint/sites.csv','TenantId,name,sharingCapability\n'+tenant+',Example,Disabled']
    ];
    const files=entries.map(([path,content])=>{
      const file=new File([content],path.split('/').at(-1),{type:'text/csv'});
      Object.defineProperty(file,'webkitRelativePath',{value:'csv-test/'+path});
      return file;
    });
    Object.defineProperty(input,'files',{value:files});
    input.dispatchEvent(new Event('change'));
  };
  await evaluate('('+String(attachBatch).replace('REPLACE_TENANT',id)+')()');
  await until('document.getElementById("announcement").textContent.includes("Batch CSV files loaded")');
  await evaluate('document.querySelector("main details").open=true; document.querySelector("main details input[type=checkbox]").click()');
  await until('document.querySelectorAll("main details input[type=checkbox]:checked").length===4');
  await evaluate('[...document.querySelectorAll("main details button")].find(x=>x.textContent==="Run selected audits").click()');
  await until('document.querySelector("a[href*=\\"externalForward\\"] .metric").textContent==="1"');
  const attachSignIns=()=>{
    const input=document.querySelector('main input[type=file]:not([webkitdirectory])');
    input.closest('.bar').querySelector('input[type=text]').value='REPLACE_TENANT';
    const contents='Date (UTC),User Principal Name,Country,Error Code\n2026-11-28T00:00:00Z,test@example.test,JP,0\n2026-11-28T01:00:00Z,test@example.test,US,0';
    const transfer=new DataTransfer();
    transfer.items.add(new File([contents],'InteractiveSignIns_2026-11-28.csv'));
    input.files=transfer.files;
    input.dispatchEvent(new Event('change'));
  };
  await evaluate('('+String(attachSignIns).replace('REPLACE_TENANT',id)+')()');
  await until('document.getElementById("announcement").textContent.includes("Interactive sign-in logs loaded")');
  await evaluate('document.querySelector("main details input[type=checkbox]").click()');
  await until('document.querySelectorAll("main details input[type=checkbox]:checked").length===5');
  await evaluate('[...document.querySelectorAll("main details button")].find(x=>x.textContent==="Run selected audits").click()');
  await until('document.querySelector("a[href*=\\"multiSuccess\\"] .metric").textContent==="1" && document.querySelector("a[href*=\\"externalForward\\"] .metric").textContent==="1"');
  console.log('Dashboard CSV smoke passed: PowerShell folder, Entra CSV, select all, and combined run.');
  console.log('Browser smoke passed: dashboard, DEMO, drilldown, language, session clearing, CSV and tenant isolation.');
  const mockMsal=()=>{
    const account={tenantId:'00000000-0000-4000-8000-000000000000',homeAccountId:'home',localAccountId:'local',name:'Session Test'};
    window.msal={PublicClientApplication:class {
      constructor(options){if(options.cache.cacheLocation!=='sessionStorage')throw new Error('Wrong cache');}
      async initialize(){}
      getAllAccounts(){return sessionStorage.getItem('mock-msal-account')?[account]:[];}
      async acquireTokenSilent({scopes}){
        if(scopes.includes('Team.ReadBasic.All')&&!sessionStorage.getItem('mock-teams-consent'))
          throw Object.assign(new Error('Needs consent'),{errorCode:'consent_required'});
        return {account,accessToken:'test-token'};
      }
      async acquireTokenPopup(){
        sessionStorage.setItem('mock-teams-consent','yes');
        return {account,accessToken:'test-token'};
      }
      async loginPopup(){
        sessionStorage.setItem('mock-msal-account','yes');
        return {account,accessToken:'test-token'};
      }
      async logoutPopup(){await this.clearCache();}
      async clearCache(){sessionStorage.removeItem('mock-msal-account');}
    }};
  };
  events.set('Fetch.requestPaused',({requestId,request})=>{
    const path=new URL(request.url).pathname;
    if(new URL(request.url).hostname==='graph.microsoft.com'){
      const endpoints={
        '/v1.0/sites':{value:[{id:'demo-site',displayName:'Audit Site',webUrl:'https://example.sharepoint.com/sites/audit'}]},
        '/v1.0/sites/demo-site/drives':{value:[{id:'demo-drive',name:'Audit Documents'}]},
        '/v1.0/roleManagement/directory/roleAssignments':{value:[{id:'assignment',principalId:'admin',roleDefinitionId:'test-role',principal:{displayName:'Test Administrator'}}]},
        '/v1.0/roleManagement/directory/roleDefinitions':{value:[{id:'test-role',templateId:'62e90394-69f5-4237-9190-012177145e10',displayName:'Global Administrator'}]},
        '/v1.0/roleManagement/directory/roleAssignmentScheduleInstances':{value:[{id:'active',principal:{displayName:'PIM Test User'},assignmentType:'Activated'}]},
        '/v1.0/roleManagement/directory/roleEligibilityScheduleInstances':{value:[]},
        '/v1.0/drives/demo-drive/root':{id:'demo-root',name:'Root'},
        '/v1.0/drives/demo-drive/items/demo-root/children':{value:[{id:'demo-folder',name:'Audit Folder',folder:{}},{id:'demo-file',name:'File'}]}
      };
      const payload=endpoints[path]||{value:[]};
      void call('Fetch.fulfillRequest',{requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:'application/json'},
          {name:'Access-Control-Allow-Origin',value:'*'},{name:'Access-Control-Allow-Headers',value:'authorization'}],
        body:Buffer.from(JSON.stringify(payload)).toString('base64')});
      return;
    }
    const body=path==='/config.json'?JSON.stringify({clientId:'test-client',auditTenantId:id}):'('+String(mockMsal)+')()';
    void call('Fetch.fulfillRequest',{requestId,responseCode:200,
      responseHeaders:[{name:'Content-Type',value:path==='/config.json'?'application/json':'text/javascript'}],
      body:Buffer.from(body).toString('base64')});
  });
  await call('Fetch.enable',{patterns:['*/config.json','*/vendor/msal.js','https://graph.microsoft.com/v1.0/*'].map(urlPattern=>({urlPattern}))});
  async function reload(){
    const before=await evaluate('performance.timeOrigin');
    await call('Page.reload',{ignoreCache:true});
    await until('performance.timeOrigin !== '+before);
  }
  await call('Page.navigate',{url});
  await until('document.getElementById("login").textContent==="Sign in with Microsoft"');
  await evaluate('document.getElementById("login").click()');
  await until('document.getElementById("identity").textContent.includes("Session Test")');
  await evaluate('const mode=document.querySelector("main details select"); mode.value="csv"; mode.dispatchEvent(new Event("change"));');
  await until('document.querySelector("main details input[type=text]")?.value==="'+id+'"');
  assert.equal(await evaluate('document.querySelector("main details").textContent.includes("AUDIT_TENANT_ID")'),true);
  await evaluate('location.hash="sharing"');
  await until('!!document.querySelector("main form")');
  await evaluate('document.querySelector("main form button").click()');
  const expand=async label=>{
    const find='[...document.querySelectorAll("main summary")].find(el=>el.textContent==='+JSON.stringify(label)+')';
    await until('!!('+find+')');
    await evaluate('('+find+').click()');
  };
  await expand('Audit Site');
  await expand('Audit Documents');
  await until('[...document.querySelectorAll("main code")].some(el=>el.textContent==="demo-drive")');
  await expand('Library root');
  await expand('Show subfolders');
  await expand('Audit Folder');
  await evaluate('[...document.querySelectorAll("main details button")].filter(el=>el.textContent==="Use as audit target").at(-1).click()');
  await until('[...document.querySelectorAll("main input")].some(el=>el.value==="demo-folder") && [...document.querySelectorAll("main input")].some(el=>el.value==="demo-drive")');
  console.log('SharePoint picker smoke passed: site, library ID, subfolder and form selection.');
  await evaluate('location.hash="teams"');
  await until('document.querySelector("h1").textContent==="Teams visibility"');
  await evaluate('[...document.querySelectorAll("main button")].find(el=>el.textContent==="Retrieve data").click()');
  await until('!!document.querySelector("[data-status=consent]")');
  assert.equal(await evaluate('sessionStorage.getItem("mock-teams-consent")'),null);
  await evaluate('[...document.querySelectorAll("main button")].find(el=>el.textContent==="Authenticate or grant access").click()');
  await until('!!document.querySelector("[data-status=partial]")');
  assert.equal(await evaluate('sessionStorage.getItem("mock-teams-consent")'),'yes');
  console.log('Audit auth smoke passed: silent refresh and explicit consent.');
  await evaluate('location.hash="roles?metric=globalAdmin"');
  await until('document.querySelector("h1")?.textContent==="Administrator roles"');
  await evaluate('[...document.querySelectorAll("main button")].find(el=>el.textContent==="Retrieve data").click()');
  await until('document.querySelector("tbody")?.textContent.includes("Test Administrator")');
  console.log('Administrator audit smoke passed: resolved role definition and filtered Global Administrator row.');
  for(const [id,expected] of [['pimActive','PIM Test User'],['pimEligible','There are no assignments of this type']]){
    await evaluate('location.hash='+JSON.stringify(id));
    await until('!!document.querySelector("main code") && document.querySelector("main code").textContent.includes("Schedule.Read.Directory")');
    await evaluate('[...document.querySelectorAll("main button")].find(el=>el.textContent==="Retrieve data").click()');
    await until('document.querySelector("main").textContent.includes('+JSON.stringify(expected)+')');
  }
  console.log('PIM audit smoke passed: active assignment and eligible zero-state.');
  await reload();
  await until('document.getElementById("identity").textContent.includes("Session Test")');
  await evaluate('document.getElementById("login").click()');
  await until('document.getElementById("login").textContent==="Sign in with Microsoft"');
  await reload();
  await until('document.getElementById("login").textContent==="Sign in with Microsoft"');
  await evaluate('document.getElementById("login").click()');
  await until('document.getElementById("identity").textContent.includes("Session Test")');
  await evaluate('const record=JSON.parse(sessionStorage.getItem("monja-auth-session")); record.lastActivity=Date.now()-21*60000; sessionStorage.setItem("monja-auth-session",JSON.stringify(record));');
  await reload();
  await until('document.getElementById("login").textContent==="Sign in with Microsoft"');
  assert.equal(await evaluate('sessionStorage.getItem("mock-msal-account")'),null);
  console.log('Mock MSAL smoke passed: reload, logout, and idle expiry.');
}finally{
  socket?.close();
  if(chrome.exitCode===null)chrome.kill();
  await wait(500);
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});
}
