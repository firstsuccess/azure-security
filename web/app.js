import {translate} from './i18n.js';
import {client,statusOf,errorDiagnostic,armRoot} from './graph.js';
import {signSummary,anomalies,group,localDateTime,result,day} from './audit.js';
import {features,requirements,cards,fetchFeature,importRows,demo,readBatchCsv,readAuditCsv,csvOutcome,sharingDiscovery,isGlobalAdmin} from './data.js';
import {csv,xlsx,combined,flat,save} from './reports.js';
import {protect,openSnapshot,changes} from './snapshot.js';

const by=id=>document.getElementById(id);
const main=by('main');
const pages=['dashboard',...Object.keys(features).filter(id=>id!=='licenses'),'export','settings','help'];
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const get=(key,fallback)=>localStorage.getItem('monja-'+key)||fallback;
const put=(key,value)=>localStorage.setItem('monja-'+key,value);
const authSessionKey='monja-auth-session';
const idleLimit=20*60000;
let language=get('language','ja'), timezone=get('timezone','Asia/Tokyo');
let data={}, context=null, msal=null, busy=null, authenticating=false, tenantHint='', generation=0, connectedAt=0, noticeTimer, selectedBatch=new Set();
let batchMode=get('batch-mode','graph'), batchBundle=null, batchSignIns=null, batchOpen=true, loadingBundle=false;
let auditTenantId='';
let dateFormat;
function updateFormat(){
  try { dateFormat=new Intl.DateTimeFormat(language,{timeZone:timezone,dateStyle:'short',timeStyle:'medium'}); }
  catch { timezone='Asia/Tokyo'; dateFormat=new Intl.DateTimeFormat(language,{timeZone:timezone,dateStyle:'short',timeStyle:'medium'}); }
}
updateFormat();
const t=key=>translate(key,language);
const inputs={};
function e(tag,text,parent,attrs={}){
  const el=document.createElement(tag);
  if(text!==undefined && text!==null) el.textContent=text;
  for(const [name,value] of Object.entries(attrs)) el.setAttribute(name,value);
  parent?.append(el);
  return el;
}
function button(key,parent,action,primary=false){
  const b=e('button',t(key),parent,{type:'button'});
  if(primary)b.className='primary';
  b.onclick=action;
  return b;
}
function link(key,parent,page=key,filter=''){
  return e('a',t(key),parent,{href:'#'+page+(filter?'?metric='+filter:'')});
}
function field(key,parent,type,value,onChange,attrs={}){
  const node=e('label',t(key),parent);
  const control=e('input',null,node,{type,...attrs});
  if(type==='checkbox')control.checked=Boolean(value);
  else if(type!=='file')control.value=value??'';
  control.onchange=()=>onChange(type==='checkbox'?control.checked:control.value,control);
  return control;
}
function select(key,parent,values,value,change){
  const label=e('label',key?t(key):null,parent);
  const s=e('select',null,label);
  for(const [id,title] of values)e('option',title,s,{value:id});
  s.value=value;
  s.onchange=()=>change(s.value);
  return s;
}
const choices=keys=>keys.map(key=>[key,t(key)]);
const numbers=keys=>keys.map(key=>[String(key),String(key)]);
function notice(key, count){
  clearTimeout(noticeTimer);
  by('announcement').textContent=t(key)+(count===undefined?'':' · '+count.toLocaleString(language)+' '+t('count'));
  noticeTimer=setTimeout(()=>{by('announcement').textContent='';},5500);
}
function route(){
  const [page,query]=location.hash.slice(1).split('?');
  return [pages.includes(page)||page==='licenses'?page:'dashboard',new URLSearchParams(query).get('metric')||''];
}
function switchContext(next){
  generation++;
  busy?.controller.abort();
  busy=null;
  batchBundle=null;
  batchSignIns=null;
  batchOpen=true;
  loadingBundle=false;
  selectedBatch.clear();
  for(const key of Object.keys(inputs))delete inputs[key];
  data=next?.mode==='demo'?demo():{};
  context=next;
  connectedAt=Date.now();
}
function setContext(mode,tenantId,name,account){
  switchContext({mode,tenantId:tenantId.toLowerCase(),name,account});
  render();
}
function rememberLogin(){
  if(context?.mode!=='live')return;
  const {tenantId,name,account}=context;
  try {
    sessionStorage.setItem(authSessionKey,JSON.stringify({tenantId,name,homeAccountId:account.homeAccountId,
      localAccountId:account.localAccountId,lastActivity:connectedAt}));
  }catch{ /* Continue with the current in-memory session if storage is unavailable. */ }
}
function forgetLogin(){
  try {sessionStorage.removeItem(authSessionKey);}catch{ /* Storage is unavailable. */ }
}
async function restoreLogin(){
  let saved;
  try {saved=JSON.parse(sessionStorage.getItem(authSessionKey));}
  catch {forgetLogin();return;}
  if(!saved)return;
  const account=saved.homeAccountId&&saved.localAccountId&&msal.getAllAccounts().find(item=>
    item.homeAccountId===saved.homeAccountId&&item.localAccountId===saved.localAccountId&&
    item.tenantId?.toLowerCase()===saved.tenantId);
  const elapsed=Date.now()-saved.lastActivity;
  if(!account||!uuid.test(saved.tenantId)||!Number.isFinite(elapsed)||elapsed<0||elapsed>=idleLimit){
    forgetLogin();
    if(account)await msal.clearCache({account});
    return;
  }
  switchContext({mode:'live',tenantId:saved.tenantId,name:saved.name||saved.tenantId,account});
  connectedAt=saved.lastActivity;
}
function format(key,value){
  if(value==null||value==='')return t('unknown');
  if(typeof value==='boolean')return t(value?'enabled':'disabled');
  if(/^(date|time|last|first|created|expiry|end|nonInteractive)$/.test(key)&&typeof value==='string'&&Number.isFinite(Date.parse(value)))return dateFormat.format(new Date(value));
  if(['reason','result','basis','protection'].includes(key))return t(value);
  return String(value);
}
function metadata(outcome){
  return {tenant:context?.name||'',tenantId:context?.tenantId||'',periodFrom:outcome?.range?.from||'',periodTo:outcome?.range?.to||'',
    observedFrom:outcome?.observedRange?.from||'',observedTo:outcome?.observedRange?.to||'',
    retrievedAt:outcome?.time||'',timezone,coverage:outcome?.scope?t(outcome.scope):'',source:outcome?.source||'',
    coverageStatus:t(outcome?.status||'idle'),retrievalError:outcome?.error?t(outcome.error):'',
    diagnostic:outcome?.diagnostic||'',retrievedRows:outcome?.rows.length??''};
}
function logout(){
  const account=context?.account;
  forgetLogin();
  switchContext(null);
  render();
  if(account)msal.logoutPopup({account,postLogoutRedirectUri:location.origin+'/redirect.html'}).catch(()=>notice('inputError'));
}
async function login(){
  if(authenticating)return;
  if(context){logout();return;}
  if(!msal){notice('clientMissing');return;}
  authenticating=true;
  const epoch=generation;
  try {
    const authority='https://login.microsoftonline.com/'+(tenantHint||'organizations');
    const answer=await msal.loginPopup({scopes:['User.Read'],prompt:'select_account',authority});
    if(epoch!==generation){await msal.clearCache({account:answer.account});return;}
    if(!uuid.test(answer.account?.tenantId||'')||answer.account.tenantId==='9188040d-6c67-4c5b-b112-36a304b66dad')throw new Error('workOnly');
    setContext('live',answer.account.tenantId,answer.account.tenantId,answer.account);
    rememberLogin();
    const session=context;
    try {
      const profile=await client(answer.accessToken).request('/organization?$select=id,displayName');
      const org=profile.value?.find(x=>x.id?.toLowerCase()===session.tenantId);
      if(context===session && org){context.name=org.displayName;rememberLogin();render();}
    } catch { /* tenant ID remains visible */ }
  } catch(error){notice(error.message==='workOnly'?'workOnly':'inputError');}
  finally{authenticating=false;}
}
async function acquire(scope, account, interactive){
  const options={scopes:scope.split(' '),account,authority:'https://login.microsoftonline.com/'+account.tenantId};
  if(interactive)return msal.acquireTokenPopup(options);
  try{return await msal.acquireTokenSilent(options);}
  catch(error){
    if(error.name==='InteractionRequiredAuthError')throw Object.assign(new Error('Interaction required'),{code:'interaction_required'});
    throw error;
  }
}
async function run(ids,interactive=false){
  if(!['live','offline'].includes(context?.mode)||busy||loadingBundle)return;
  const useCsv=!interactive&&(batchMode==='csv'||context.mode==='offline');
  const bundle={...batchBundle?.outcomes,signins:batchSignIns};
  const request={controller:new AbortController(),count:0};
  const session=context;
  const epoch=generation;
  busy=request;
  render();
  try {
    for(const id of ids){
      if(request.controller.signal.aborted||generation!==epoch)break;
      request.id=id; request.count=0;
      try {
        if(useCsv&&bundle?.[id]){
          data[id]=bundle[id];
          state(id).selected.clear();
          state(id).page=0;
          continue;
        }
        if(context.mode!=='live'||!features[id].scope)continue;
        const answer=await acquire(features[id].scope,session.account,interactive);
        if(answer.account?.tenantId?.toLowerCase()!==session.tenantId) throw new Error('Tenant mismatch');
        if(request.controller.signal.aborted||epoch!==generation)break;
        const input={...state(id)};
        if(id==='signins'||id==='legacy'){
          input.from=localDateTime(input.from,timezone);
          input.to=localDateTime(input.to,timezone);
        }
        const signal=AbortSignal.any([request.controller.signal,AbortSignal.timeout(10*60*1000)]);
        const progress=count=>{request.count=count;const meter=by('progress');if(meter)meter.textContent=t(id)+' · '+count;};
        const api=client(answer.accessToken,features[id].resource==='arm'?{root:armRoot}:{});
        const outcome=id==='mail'?await mail(answer.accessToken,input,signal):await fetchFeature(id,api,{input,progress,signal});
        if(epoch===generation)data[id]=outcome;
      } catch(error) {
        if(epoch===generation)data[id]=result([],{status:statusOf(error),error:statusOf(error),diagnostic:errorDiagnostic(error)});
      }
      if(epoch===generation)render();
    }
  } finally {if(busy===request){busy=null;render();}}
}
async function mail(token,input,signal){
  const period=String(input.days);
  if(!['7','30','90','180'].includes(period))throw new Error('invalidRange');
  const response=await fetch('/mail-report?days='+period,{headers:{Authorization:'Bearer '+token},signal});
  if(!response.ok){const error=await response.json().catch(()=>({}));throw Object.assign(new Error('Report'),{status:response.status,code:error.code});}
  const parsed=globalThis.Papa.parse(await response.text(),{header:true,skipEmptyLines:'greedy'});
  if(parsed.errors.length)throw new Error('invalidImport');
  return result(importRows('mail',parsed.data),{scope:'mailNote'});
}
function status(node,outcome){
  const s=outcome?.status||'idle';
  e('span',t(s),node,{class:'pill','data-status':s});
  if(outcome)e('small',' · '+t('time')+' '+format('time',outcome.time)+' · '+t('count')+' '+outcome.rows.length,node);
}
function heading(key){e('h1',t(key),main);}
function note(key,parent=main,warning=false){e('p',t(key),parent,{class:'note'+(warning?' warn':'')});}
function panel(parent=main){return e('section',null,parent,{class:'panel'});}
function csvError(error){
  return ['csvTenantMismatch','csvNoRows','signInCsvInvalid'].includes(error.message)?error.message:'inputError';
}
async function loadBatchSource(files, kind, tenantId){
  if(!files.length)return;
  const session=context;
  if(kind==='signins'&&tenantId!==session.tenantId){notice('csvTenantMismatch');return;}
  loadingBundle=true;
  batchOpen=true;
  render();
  try{
    if(kind==='signins'){
      const rows=await readAuditCsv('signins',files,session.tenantId,globalThis.Papa.parse,{}, {interactive:true});
      if(context!==session)return;
      batchSignIns=csvOutcome('signins',rows,'CSV','interactiveCsvScope');
      notice('signInCsvReady',batchSignIns.rows.length);
    }else{
      const outcomes=await readBatchCsv(files,session.tenantId,globalThis.Papa.parse);
      if(context!==session)return;
      batchBundle={outcomes,name:files[0].webkitRelativePath.split('/')[0]};
      notice('batchFolderReady');
    }
  }catch(error){
    if(context===session){
      if(kind==='signins'){batchSignIns=null;notice(csvError(error));}
      else {batchBundle=null;notice('batchFolderInvalid');}
    }
  }finally{
    if(context===session){loadingBundle=false;render();}
  }
}
function batchControls(parent){
  const offline=context.mode==='offline';
  const csvMode=batchMode==='csv'||offline;
  const opts=e('details',null,parent);
  opts.open=batchOpen;
  e('summary',t('batch'),opts);
  opts.addEventListener('toggle',()=>{if(opts.isConnected)batchOpen=opts.open;});
  const sources=e('div',null,opts,{class:'bar'});
  if(!offline)select('source',sources,[['graph',t('graphMode')],['csv',t('csvMode')]],batchMode,value=>{
    batchMode=value;put('batch-mode',value);batchOpen=true;render();
  }).disabled=Boolean(busy)||loadingBundle;
  if(csvMode){
    field('batchFolder',sources,'file','',(_,control)=>loadBatchSource([...control.files],'folder'),
      {webkitdirectory:'',multiple:''}).disabled=Boolean(busy)||loadingBundle;
    if(batchBundle)e('small',batchBundle.name+' · '+Object.keys(batchBundle.outcomes).map(t).join(', '),sources);
    note(offline?'batchOfflineHelp':'batchCsvHelp',opts);
    const signInSource=e('div',null,opts,{class:'bar'});
    const tenant=field('tenantInput',signInSource,'text',auditTenantId,()=>{});
    field('signInCsv',signInSource,'file','',(_,control)=>{
      const files=[...control.files];
      control.value='';
      return loadBatchSource(files,'signins',tenant.value.trim().toLowerCase());
    },{accept:'.csv,text/csv',multiple:''}).disabled=Boolean(busy)||loadingBundle;
    if(batchSignIns)e('small',t('signInCsvReady')+' · '+batchSignIns.rows.length+' '+t('count'),signInSource);
    note('auditTenantDefault',opts);
    note('signInCsvHelp',opts);
  }
  const available=Object.keys(features).filter(id=>id!=='sharing'&&(
    !offline&&features[id].scope || csvMode&&(Boolean(batchBundle?.outcomes[id])||id==='signins'&&batchSignIns)
  ));
  const bar=e('div',null,opts,{class:'bar'});
  const selected=()=>available.filter(id=>selectedBatch.has(id));
  const all=field('selectAll',bar,'checkbox',false,checked=>{
    for(const [id,checkbox] of checks){checkbox.checked=checked;update(id,checked);}
    sync();
  });
  const update=(id,checked)=>checked?selectedBatch.add(id):selectedBatch.delete(id);
  const checks=available.map(id=>[id,field(id,bar,'checkbox',selectedBatch.has(id),checked=>{update(id,checked);sync();})]);
  const execute=button('batch',bar,()=>{
    batchOpen=true;
    run(selected());
  });
  function sync(){
    const count=selected().length;
    all.checked=count===available.length&&count>0;
    all.indeterminate=count>0&&count<available.length;
    execute.disabled=Boolean(busy)||loadingBundle||!count||csvMode&&!batchBundle&&!batchSignIns;
  }
  sync();
}
function dashboard(){
  const box=e('section',null,main,{class:'hero'});e('h1',t('dashboard'),box);note('intro',box);
  const bar=e('div',null,box,{class:'bar'});
  if(!context){
    button('demo',bar,()=>setContext('demo','00000000-0000-4000-8000-000000000000','Demo'),true);
    button('offline',bar,()=>{location.hash='settings';});
    if(!msal)note('clientMissing',box);
  } else {
    button('workbook',bar,()=>downloadAll(),true);
    if(context.mode!=='demo')batchControls(box);
  }
  const grid=e('div',null,main,{class:'grid'});
  for(const [key,id,measure] of cards){
    const outcome=data[id];
    const card=e('a',null,grid,{class:'card',href:'#'+id+'?metric='+key});
    e('strong',t(key),card);
    let metric=outcome?.rows.length||outcome?.status==='ok'?measure(outcome.rows):null;
    if(outcome?.status==='partial'&&metric===0)metric=null;
    e('span',metric==null?'—':metric,card,{class:'metric'});
    status(card,outcome);
    if(outcome?.range)e('small',t('range')+' '+format('date',outcome.range.from)+' – '+format('date',outcome.range.to),e('div',null,card));
  }
}
function state(id){
  return inputs[id]??={q:'',result:'all',min:2,days:id==='inactive'?90:7,sort:features[id]?.order||'',descending:true,page:0,size:25,
    hidden:new Set(),selected:new Set(),visibility:id==='teams'?'public':'all',output:'filtered',mode:'aggregate',enabled:'all',userType:'all',interactive:'all',basis:'all'};
}
function sharingPicker(parent,p,driveInput,itemInput){
  const picker=e('details',null,parent);
  picker.open=true;
  e('summary',t('browseLibraries'),picker);
  const search=e('form',null,picker,{class:'bar'});
  const keyword=field('siteKeyword',search,'search',p.siteKeyword,v=>{p.siteKeyword=v;});
  const searchButton=e('button',t('findSites'),search,{type:'submit'});
  const results=e('div',null,picker);
  const session=context;
  async function load(kind,value,output,display,interactive=false){
    output.replaceChildren(e('small',t('loading')));
    try{
      const answer=await acquire(features.sites.scope,session.account,interactive);
      if(answer.account?.tenantId?.toLowerCase()!==session.tenantId)throw new Error('Tenant mismatch');
      if(context!==session||!output.isConnected)return false;
      const found=await sharingDiscovery(client(answer.accessToken),kind,value,AbortSignal.timeout(60000));
      if(context!==session||!output.isConnected)return false;
      output.replaceChildren();
      if(Array.isArray(found)&&!found.length)e('p',t('noBrowseResults'),output,{class:'note'});
      else display(found,output);
      return true;
    }catch(error){
      if(context===session&&output.isConnected){
        const status=statusOf(error);
        output.replaceChildren(e('p',t(status),null,{class:'note warn'}));
        if(status==='consent')button('consentButton',output,()=>load(kind,value,output,display,true));
      }
      return false;
    }
  }
  function branch(parent,label,action){
    const node=e('details',null,parent);
    e('summary',label,node);
    const body=e('div',null,node);
    let loaded=false, pending=false;
    node.ontoggle=async()=>{
      if(!node.open||loaded||pending)return;
      pending=true;
      try{loaded=await action(body);}finally{pending=false;}
    };
    return node;
  }
  function folder(parent,site,drive,item){
    const actions=e('div',null,parent,{class:'bar'});
    button('selectAuditTarget',actions,()=>{
      driveInput.value=p.driveId=drive.id;
      itemInput.value=p.itemId=item.id;
      p.target={site:site.webUrl||site.displayName||site.id,library:drive.name};
      notice('targetSelected');
    });
    e('code',item.id,actions);
    branch(parent,t('browseFolders'),body=>load('folders',{driveId:drive.id,id:item.id},body,(folders,output)=>{
      for(const child of folders){
        const node=e('details',null,output);
        e('summary',child.name||child.id,node);
        folder(node,site,drive,child);
      }
    }));
  }
  search.onsubmit=async event=>{
    event.preventDefault();
    if(searchButton.disabled)return;
    searchButton.disabled=true;
    p.siteKeyword=keyword.value.trim();
    try{
      await load('sites',p.siteKeyword,results,(sites,output)=>{
        for(const site of sites)branch(output,site.displayName||site.name||site.id,siteBody=>
          load('drives',site,siteBody,(drives,libraryList)=>{
            for(const drive of drives){
              const library=e('details',null,libraryList);
              e('summary',drive.name||drive.id,library);
              e('code',drive.id,library);
              branch(library,t('libraryRoot'),body=>load('root',{driveId:drive.id},body,(item,root)=>folder(root,site,drive,item)));
            }
          })
        );
      });
    }finally{searchButton.disabled=false;}
  };
}
function configControls(id,p,parent,metric){
  const bar=e('div',null,parent,{class:'bar'});
  const change=(key,value)=>{p[key]=value;p.page=0;render();};
  field('search',bar,'search',p.q,value=>change('q',value));
  if(id==='signins'||id==='legacy'){
    select('days',bar,[['1','24h'],['7','7d'],['30','30d']],String(p.days),v=>{p.from='';p.to='';change('days',Number(v));});
    field('from',bar,'datetime-local',p.from,v=>{p.from=v;if(data[id]?.source==='CSV')render();});
    field('to',bar,'datetime-local',p.to,v=>{p.to=v;if(data[id]?.source==='CSV')render();});
  }
  if(id==='signins'){
    select('result',bar,choices(['success','failure','all']),p.result,v=>change('result',v));
    select('minCountries',bar,numbers([0,1,2,3,4]),String(p.min),v=>change('min',Number(v)));
    select('details',bar,choices(['aggregate','raw','anomalies']),p.mode,v=>change('mode',v));
    for(const key of ['country','city','ip','app','upn'])field(key,bar,'search',p[key],v=>change(key,v));
    select('interactive',bar,choices(['all','enabled','disabled']),p.interactive,v=>change('interactive',v));
  }
  if(id==='signins'||id==='inactive'){
    select('accountEnabled',bar,choices(['all','enabled','disabled']),p.enabled,v=>change('enabled',v));
    select('userType',bar,[['all',t('all')],['member','Member'],['guest','Guest']],p.userType,v=>change('userType',v));
  }
  if(id==='inactive'){
    select('days',bar,numbers([7,30,60,90,180]),String(p.days),v=>{p.cutoff='';change('days',Number(v));});
    field('from',bar,'datetime-local',p.cutoff,v=>change('cutoff',v));
    select('basis',bar,choices(['all','lastSuccess','unrecorded','unavailable']),p.basis,v=>change('basis',v));
    field('licenses',bar,'checkbox',p.licensed,v=>change('licensed',v));
    field('admin',bar,'checkbox',p.adminOnly,v=>change('adminOnly',v));
  }
  if(id==='mail') select('days',bar,numbers([7,30,90,180]),String(p.days),v=>change('days',Number(v)));
  if(id==='teams')select('visibility',bar,choices(['all','public','private']),p.visibility,v=>change('visibility',v));
  if(id==='sharing'&&context?.mode==='live'){
    const [driveInput,itemInput]=['driveId','itemId'].map(key=>field(key,bar,'text',p[key],v=>{p[key]=v;p.target=null;}));
    field('recursive',bar,'checkbox',p.recursive,v=>{p.recursive=v;});
    sharingPicker(parent,p,driveInput,itemInput);
  }
  if(context?.mode==='live'&&features[id].scope){
    button('refresh',bar,()=>run([id]),true).disabled=Boolean(busy);
    if((data[id]?.error||data[id]?.status)==='consent')
      button('consentButton',bar,()=>run([id],true)).disabled=Boolean(busy);
  }
  if(metric)link(id,bar);
}
const matchBool=(value,filter)=>filter==='all'||value===(filter==='enabled');
function listRows(id,p,metric){
  const outcome=data[id];
  const administratorRows=data.roles?.rows||[];
  const admins=new Set(administratorRows.flatMap(r=>[r.upn?.toLowerCase(),r.principalId]).filter(Boolean));
  const mfaRows=new Map((data.mfa?.rows||[]).filter(r=>r.upn).map(r=>[r.upn.toLowerCase(),r.registered]));
  const names=new Map((data.licenses?.rows||[]).map(r=>[r.id,r.name]));
  const rows=(outcome?.rows||[]).map(r=>{
    if(id!=='inactive')return r;
    const login=r.upn?.toLowerCase();
    return {...r,admin:admins.has(login)||admins.has(r.id)?true:null,registered:mfaRows.get(login)??null,
      licenses:r.licenses?.split(', ').map(code=>names.get(code)||code).join(', ')};
  });
  const matchesText=(v,q)=>!q||String(v??'').toLowerCase().includes(q.trim().toLowerCase());
  let from='',to='',cutoff=Date.now()-p.days*day;
  try {
    if(outcome?.source==='CSV'&&id==='signins'){from=localDateTime(p.from,timezone);to=localDateTime(p.to,timezone);}
    if(id==='inactive'&&p.cutoff) cutoff=Date.parse(localDateTime(p.cutoff,timezone));
  }catch{notice('inputError');}
  const filtered=rows.filter(r=>{
    if(!Object.values(flat(r)).some(v=>matchesText(v,p.q)))return false;
    if(id==='signins'){
      if(from&&r.date<from||to&&r.date>to)return false;
      const type=metric==='multiSuccess'?'success':['multiFailure','failed'].includes(metric)?'failure':p.result;
      if(type!=='all'&&r.result!==type)return false;
      if(!['country','city','ip','app','upn'].every(key=>matchesText(r[key],p[key])))return false;
      if(!matchBool(r.interactive,p.interactive))return false;
    }
    if(id==='signins'||id==='inactive'){
      if(!matchBool(r.accountEnabled,p.enabled)||p.userType!=='all'&&r.userType?.toLowerCase()!==p.userType)return false;
    }
    if(id==='inactive'){
      if(p.licensed&&!r.licenses)return false;
      if(p.adminOnly&&r.admin!==true)return false;
      if(metric==='unrecorded')return r.basis==='unrecorded';
      if(p.basis!=='all'&&r.basis!==p.basis)return false;
      if(r.basis==='lastSuccess'){
        return Date.parse(r.last)<=(metric==='stale'?Date.now()-90*day:cutoff);
      }
      if(metric==='stale')return false;
    }
    if(id==='teams'&&(metric==='publicTeams'||p.visibility!=='all')&&r.visibility?.toLowerCase()!==(metric==='publicTeams'?'public':p.visibility))return false;
    if(metric==='globalAdmin')return isGlobalAdmin(r);
    if(metric==='orgSites')return r.organizationWide===true;
    if(metric==='notRegistered')return r.registered===false;
    if(metric==='mfaReview')return r.protection==='needsReview';
    if(metric==='externalForward'||metric==='internalForward')return r.direction===(metric==='externalForward'?'external':'internal')&&r.enabled!==false&&['mailbox','inbox','transport'].includes(r.route);
    if(metric==='externalSites'||metric==='externalItems')return r.external===true;
    if(metric==='anonymous')return r.linkType==='anonymous';
    if(metric==='noExpiry')return r.external===true&&r.expiryState==='noExpiry';
    if(metric==='smtp')return r.protocol==='SMTP'&&Number(r.success)>0;
    if(metric==='basic')return r.authentication==='Basic'&&Number(r.success)>0;
    return true;
  });
  const view=id!=='signins'||p.mode==='raw'||metric==='failed'?filtered:p.mode==='anomalies'?anomalies(filtered,{
    countries:get('countries','').toUpperCase().split(/[,\s]+/).filter(Boolean),minutes:Number(get('minutes','60')),failures:Number(get('failures','5')),admins
  }):signSummary(filtered,metric==='multiSuccess'||metric==='multiFailure'?2:p.min);
  const sort=metric==='failed'&&p.sort==='count'?'date':p.sort;
  if(sort)view.sort((a,b)=>{
    const x=a[sort],y=b[sort];
    if(x==null||y==null)return x==null?(y==null?0:1):-1;
    return (typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),language,{numeric:true}))*(p.descending?-1:1);
  });
  return {view,filtered,rows};
}
function detail(row,parent){
  const dl=e('dl',null,parent,{class:'detail-grid'});
  for(const [key,value] of Object.entries(flat(row))){e('dt',t(key),dl);e('dd',format(key,value),dl);}
}
function tree(rows,levels,parent){
  if(!levels.length){
    for(const row of rows){const d=e('details',null,parent);e('summary',format('date',row.date)+' · '+t(row.result),d);d.addEventListener('toggle',()=>{if(d.open&&d.children.length===1)detail(row,d);});}
    return;
  }
  const [key,...rest]=levels;
  for(const [label,items] of group(rows,r=>r[key]||t('unknown'))){
    const branch=e('details',null,parent);
    e('summary',label+' · '+items.length,branch);
    branch.addEventListener('toggle',()=>{if(branch.open&&branch.children.length===1)tree(items,rest,branch);});
  }
}
function downloadAll(){xlsx(combined(data,metadata,t),exportFormat).catch(()=>notice('inputError'));}
function snapshotPanel(){
  const box=panel();
  e('h2',t('snapshots'),box);
  note('snapshotHelp',box);
  if(!context)return;
  const credentials=e('div',null,box,{class:'bar'});
  const password=field('passphrase',credentials,'password','',()=>{},{autocomplete:'off'});
  const baseline=field('snapshots',credentials,'file','',()=>{},{accept:'.monja'});
  const output=e('div',null,box);
  const snapshot=session=>({tenantId:session.tenantId,savedAt:new Date().toISOString(),
    metrics:Object.fromEntries(cards.map(([name,id,measure])=>{
      const info=data[id];
      return [name,{status:info?.status||'idle',count:info&&(info.rows.length||info.status==='ok')?measure(info.rows):null}];
    }))});
  button('saveSnapshot',credentials,async()=>{
    const session=context;
    try {
      const content=await protect(snapshot(session),password.value);
      if(context===session)save('monja-audit.monja',content,'application/octet-stream');
    }catch{notice('inputError');}
    finally{password.value='';}
  });
  button('compareSnapshot',credentials,async()=>{
    const session=context;
    output.replaceChildren();
    try{
      const file=baseline.files[0];
      if(!file||file.size>50*1024*1024)throw new Error('Invalid snapshot');
      const now=snapshot(session);
      const before=await openSnapshot(new Uint8Array(await file.arrayBuffer()),password.value,session.tenantId);
      if(context!==session)return;
      const table=e('table',null,e('div',null,output,{class:'scroll'}));
      const head=e('tr',null,e('thead',null,table));
      for(const label of ['details','before','after','delta'])e('th',t(label),head);
      const body=e('tbody',null,table);
      for(const row of changes(before,now)){
        const line=e('tr',null,body);e('th',t(row.metric),line);
        for(const key of ['before','after','delta'])e('td',row[key]??'—',line);
      }
    }catch{notice('inputError');}
    finally{password.value='';}
  });
}
function download(type,id,rows){
  try{
    if(type==='CSV')csv(rows,metadata(data[id]),exportFormat);
    else xlsx([[features[id].sheet||'Audit',rows,metadata(data[id])]],exportFormat).catch(()=>notice('inputError'));
  }catch{notice('inputError');}
}
const exportFormat=(key,value)=>typeof value==='string'&&/^(date|last|first|time|created|expiry|end)$/.test(key)&&Number.isFinite(Date.parse(value))?format(key,value):value;
function table(id,p,metric,parent){
  const {view,filtered,rows}=listRows(id,p,metric);
  const keys=[...new Set(view.flatMap(r=>Object.keys(flat(r))))];
  const controls=e('div',null,parent,{class:'bar'});
  const filters=e('details',null,controls,{class:'columns'});
  e('summary',t('columns'),filters);
  for(const key of keys)field(key,filters,'checkbox',!p.hidden.has(key),v=>{if(v)p.hidden.delete(key);else p.hidden.add(key);render();by('main').querySelector('.columns').open=true;});
  const total=Math.max(1,Math.ceil(view.length/p.size));
  p.page=Math.min(p.page,total-1);
  const current=view.slice(p.page*p.size,(p.page+1)*p.size);
  const scroll=e('div',null,parent,{class:'scroll',tabindex:'0'});
  button('fullscreen',controls,()=>scroll.requestFullscreen().catch(()=>notice('inputError')));
  select('export',controls,choices(['page','filtered','all','selected','aggregate','raw']),p.output,v=>{p.output=v;});
  const exportRows=()=>p.output==='page'?current:p.output==='all'?rows:p.output==='selected'?view.filter(r=>p.selected.has(rowKey(r)))
    :p.output==='raw'?filtered:p.output==='aggregate'&&id==='signins'?signSummary(filtered,0):view;
  for(const type of ['CSV','Excel'])button(type,controls,()=>download(type,id,exportRows()));
  const tab=e('table',null,scroll);
  const tr=e('tr',null,e('thead',null,tab));
  e('th','#',tr,{scope:'col'}); e('th',t('selected'),tr,{scope:'col'});
  const shown=keys.filter(key=>!p.hidden.has(key));
  for(const key of shown){
    const th=e('th',null,tr,{scope:'col','aria-sort':p.sort===key?(p.descending?'descending':'ascending'):'none'});
    const box=e('div',null,th,{class:'resize'});
    const b=button(key,box,()=>{p.descending=p.sort===key?!p.descending:false;p.sort=key;render();});
    if(p.sort===key)b.append(p.descending?' ↓':' ↑');
  }
  e('th',t('details'),tr,{scope:'col'});
  const tbody=e('tbody',null,tab);
  current.forEach((r,i)=>{
    const row=e('tr',null,tbody);
    if(id==='mfa'&&r.admin&&(r.registered===false||r.protection==='needsReview'))row.className='highlight';
    e('td',p.page*p.size+i+1,row);
    const checkbox=e('input',null,e('td',null,row),{type:'checkbox','aria-label':t('selected')+' '+(r.upn||i+1)});
    const key=rowKey(r);checkbox.checked=p.selected.has(key);
    checkbox.onchange=()=>{if(checkbox.checked)p.selected.add(key);else p.selected.delete(key);};
    for(const k of shown){const value=format(k,r[k]);e('td',value,row,{title:value});}
    const details=e('details',null,e('td',null,row,{class:'details'}));e('summary',t('details'),details);
    details.addEventListener('toggle',()=>{if(details.open&&details.children.length===1){
      if(r.details?.length)tree(r.details,['country','city','ip'],details);else detail(r,details);
    }});
  });
  const bottom=e('div',null,parent,{class:'bar'});
  button('previous',bottom,()=>{p.page--;render();}).disabled=p.page===0;
  e('span',(p.page+1)+' / '+total+' · '+view.length+' '+t('count'),bottom);
  button('next',bottom,()=>{p.page++;render();}).disabled=p.page+1>=total;
  select('count',bottom,numbers([10,25,50,100]),String(p.size),v=>{p.size=Number(v);p.page=0;render();});
}
function rowKey(row){return row.id||JSON.stringify(flat(row));}
function csvImport(id,parent){
  if(!context||context.mode==='demo'||['licenses','azure','pimActive','pimEligible','defaults'].includes(id))return;
  const section=e('details',null,parent);e('summary',t('import'),section);
  if(id==='signins'){
    section.open=data[id]?.source==='CSV'||['license','permission'].includes(data[id]?.error||data[id]?.status);
    note('portalCsvHelp',section);
    e('a',t('openSignInPortal'),section,{
      href:'https://portal.azure.com/#view/Microsoft_AAD_IAM/SignInEventsV3Blade',target:'_blank',rel:'noopener noreferrer'
    });
  }
  const bar=e('div',null,section,{class:'bar'});
  const mapping=field('mapping',bar,'text','',()=>{},{placeholder:'{"upn":"Custom Name"}'});
  const source=select('source',bar,[['CSV',t('csvImportSource')],['PowerShell CSV',t('powerShellSource')]],'CSV',()=>{});
  const tenant=field('tenantInput',bar,'text',auditTenantId,()=>{});
  if(id==='signins')note('confirmImportTenant',section);
  field('import',bar,'file','',async (_,control)=>{
    const session=context;
    const importedFrom=source.value;
    try{
      if(tenant.value.trim().toLowerCase()!==session.tenantId){notice('csvTenantMismatch');return;}
      if(!control.files.length)return;
      const map=JSON.parse(mapping.value||'{}');
      if(!map||Array.isArray(map)||Object.values(map).some(v=>typeof v!=='string'))throw new Error('Invalid mapping');
      const rows=await readAuditCsv(id,control.files,session.tenantId,globalThis.Papa.parse,map);
      if(context!==session)return;
      const existing=data[id];
      data[id]=csvOutcome(id,[...(existing?.source===importedFrom?existing.rows:[]),...rows],importedFrom);
      const filters=state(id);
      filters.selected.clear();
      filters.page=0;
      render();
      notice('imported',data[id].rows.length);
    }catch(error){if(context===session)notice(csvError(error));}
    finally{control.value='';}
  },{accept:'.csv,text/csv',multiple:''});
}
function list(id,metric){
  heading(id);
  if(metric)note(metric);
  const outcome=data[id];
  const info=panel();
  status(info,outcome);
  if(id==='pimActive'||id==='pimEligible'){
    if(!outcome||outcome.status!=='ok'){
      note('pimRequirements',info);
      e('code',features[id].scope,info);
    }
    if(outcome?.status==='ok'&&!outcome.rows.length)note('pimNoAssignments',info);
  }
  if(outcome){
    const m=metadata(outcome);
    const lines=[[t('source'),m.source],[t('scope'),m.coverage],[t('target'),t('unknown')]];
    if(m.periodFrom)lines.push([t('range'),format('date',m.periodFrom)+' – '+format('date',m.periodTo)]);
    if(m.observedFrom)lines.push([t('observedRange'),format('date',m.observedFrom)+' – '+format('date',m.observedTo)]);
    if(m.retrievalError)lines.push([t('result'),m.retrievalError]);
    if(m.diagnostic)lines.push([t('errorCode'),m.diagnostic]);
    e('p',lines.map(pair=>pair.join(' · ')).join('  |  '),info,{class:'note'});
  }
  if(id==='signins')note('geoNote',info);
  if(id==='mail')note('mailNote',info);
  if(id==='teams')note('teamsNote',info);
  if(id==='mfa')note('mfaNote',info);
  const p=state(id);
  configControls(id,p,info,metric);
  csvImport(id,info);
  table(id,p,metric,panel());
}
function settings(){
  heading('settings');
  const a=panel();note('workOnly',a);
  if(!msal)note('clientMissing',a);
  const bar=e('div',null,a,{class:'bar'});
  if(!context){
    if(msal)field('tenantHint',bar,'text',tenantHint,value=>{
      const id=value.trim().toLowerCase();
      tenantHint=uuid.test(id)?id:'';
      if(id&&!tenantHint)notice('inputError');
    });
    const tid=field('tenantInput',bar,'text',auditTenantId,()=>{});
    button('offline',bar,()=>{
      const id=tid.value.trim();
      if(!uuid.test(id)){notice('inputError');return;}
      setContext('offline',id,id);
    },true);
  }
  field('timezone',bar,'text',timezone,value=>{
    try{new Intl.DateTimeFormat('ja',{timeZone:value});timezone=value;put('timezone',value);updateFormat();render();}
    catch{notice('inputError');}
  });
  field('allowedCountries',bar,'text',get('countries',''),v=>put('countries',v));
  field('minutes',bar,'number',get('minutes','60'),v=>{if(Number(v)>0)put('minutes',v);},{min:'1'});
  field('failure',bar,'number',get('failures','5'),v=>{if(Number(v)>0)put('failures',v);},{min:'1'});
  const grid=e('table',null,e('div',null,panel(),{class:'scroll'}));
  const head=e('tr',null,e('thead',null,grid));
  for(const title of [t('details'),'Delegated Permission','API / PowerShell',t('license'),t('role'),t('range'),t('adminConsent'),'CSV',t('result')])e('th',title,head);
  const tb=e('tbody',null,grid);
  for(const [id,feature] of Object.entries(features)){
    const row=e('tr',null,tb);
    const cell=e('td',null,row);link(id,cell);
    e('td',feature.scope||'—',row);
    e('td',feature.path,row);
    for(const value of requirements[id])e('td',t(value),row);
    status(e('td',null,row),data[id]);
  }
}
function render(){
  const [page,metric]=route();
  document.documentElement.lang=language==='zh'?'zh-CN':language;
  by('brand').textContent=t('brand');by('subtitle').textContent=t('subtitle');
  by('login').textContent=t(context?'logout':'login');
  by('identity').replaceChildren();
  if(context?.mode==='demo')e('span','DEMO',by('identity'),{class:'demo'});
  else if(context)by('identity').textContent=[context.name,context.name===context.tenantId?'':context.tenantId,context.account?.name||context.account?.username].filter(Boolean).join(' · ');
  else by('identity').textContent=t('disconnected');
  const nav=by('nav');nav.replaceChildren();
  for(const id of pages){const a=link(id,nav);if(page===id)a.setAttribute('aria-current','page');}
  main.replaceChildren();
  if(busy){
    const bar=e('div',null,panel(),{class:'bar'});
    e('span',t(busy.id||'batch')+' · '+busy.count,bar,{id:'progress',role:'status'});
    button('cancel',bar,()=>busy?.controller.abort());
  }
  if(page==='dashboard')dashboard();
  else if(page in features)list(page,metric);
  else if(page==='settings')settings();
  else if(page==='export'){heading(page);button('workbook',panel(),downloadAll,true);snapshotPanel();}
  else {
    heading(page);
    const box=panel();
    for(const key of ['intro','workOnly','offlineHelp','geoNote','mailNote','teamsNote','mfaNote'])note(key,box);
    e('h2',t('githubSource'),box);
    const repository='https://github.com/firstsuccess/azure-security';
    e('a',repository,box,{href:repository,target:'_blank',rel:'noopener noreferrer'});
  }
}
by('login').onclick=login;
by('menu').onclick=()=>by('nav').classList.toggle('open');
by('language').value=language;
by('language').onchange=ev=>{language=ev.target.value;put('language',language);updateFormat();render();};
document.documentElement.dataset.theme=get('theme','light');
by('theme').onclick=()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;put('theme',theme);};
window.addEventListener('hashchange',()=>{by('nav').classList.remove('open');render();main.focus();});
function expireIdleSession(){
  if(!context||Date.now()-connectedAt<idleLimit)return false;
  const account=context.account;
  forgetLogin();
  switchContext(null);
  if(account)msal.clearCache({account}).catch(()=>{});
  render();
  return true;
}
for(const event of ['pointerdown','keydown'])window.addEventListener(event,()=>{
  if(!context||expireIdleSession())return;
  connectedAt=Date.now();
  rememberLogin();
},{passive:true});
setInterval(expireIdleSession,15000);
try{
  const config=await fetch('/config.json').then(r=>r.json());
  if(uuid.test(config.auditTenantId||''))auditTenantId=config.auditTenantId.toLowerCase();
  if(config.clientId&&globalThis.msal){
    const instance=new globalThis.msal.PublicClientApplication({
      auth:{clientId:config.clientId,authority:'https://login.microsoftonline.com/organizations',redirectUri:location.origin+'/redirect.html'},
      cache:{cacheLocation:'sessionStorage'}
    });
    await instance.initialize();msal=instance;
    await restoreLogin();
  }
}catch{notice('inputError');}
render();
