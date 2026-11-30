import {collect, parseRange, result, signIn, signSummary, userActivity, mfa, dedupe, unique, iso} from './audit.js';
import {statusOf} from './graph.js';
export const features = {
  signins: {scope:'AuditLog.Read.All', path:'/auditLogs/signIns', sheet:'SignInDetails', order:'count'},
  inactive: {scope:'User.Read.All AuditLog.Read.All', path:'/users', sheet:'InactiveUsers', order:'days'},
  forwarding: {scope:'', path:'Exchange Online PowerShell', sheet:'MailForwarding'},
  legacy: {scope:'AuditLog.Read.All', path:'/auditLogs/signIns', sheet:'LegacyProtocols'},
  mail: {scope:'Reports.Read.All', path:'/reports/getEmailActivityUserDetail', sheet:'MailActivity', order:'sent'},
  roles: {scope:'RoleManagement.Read.Directory', path:'/roleManagement/directory/roleAssignments', sheet:'AdminRoles'},
  pimActive: {scope:'RoleAssignmentSchedule.Read.Directory', path:'/roleManagement/directory/roleAssignmentScheduleInstances'},
  pimEligible: {scope:'RoleEligibilitySchedule.Read.Directory', path:'/roleManagement/directory/roleEligibilityScheduleInstances'},
  azure: {scope:'https://management.azure.com/user_impersonation', path:'/subscriptions', resource:'arm'},
  teams: {scope:'Team.ReadBasic.All', path:'/teams', sheet:'PublicTeams'},
  sharing: {scope:'Files.Read.All', path:'/drives/{drive-id}/items/{item-id}/permissions', sheet:'ExternalSharing'},
  mfa: {scope:'AuditLog.Read.All', path:'/reports/authenticationMethods/userRegistrationDetails', sheet:'MFA'},
  defaults: {scope:'Policy.Read.All', path:'/policies/identitySecurityDefaultsEnforcementPolicy'},
  sites: {scope:'Sites.Read.All', path:'/sites?search=*', sheet:'PublicSharePoint'},
  licenses: {scope:'LicenseAssignment.Read.All', path:'/subscribedSkus'}
};
export const sheets = ['Summary','SignInSuccess','SignInFailure','SignInDetails','InactiveUsers','MailForwarding','LegacyProtocols','MailActivity','AdminRoles','PublicTeams','PublicSharePoint','ExternalSharing','MFA','ScanStatus'];
export const requirements={
  signins:['Entra P1 / P2','Reports Reader','7 / 30 d','required','available'],
  inactive:['Entra P1 / P2','Reports Reader','signInActivity','required','available'],
  forwarding:['Exchange Online','Exchange RBAC','Current','service','available'],
  legacy:['Entra P1 / P2','Reports Reader / Exchange RBAC','7 / 30 d','required','available'],
  mail:['Microsoft 365 / Exchange Online','Reports Reader','D7 / D30 / D90 / D180','required','available'],
  roles:['Microsoft Entra ID','Directory Readers','Current','required','available'],
  pimActive:['Entra P2 / ID Governance','Global Reader / Security Reader','Current','required','unavailable'],
  pimEligible:['Entra P2 / ID Governance','Global Reader / Security Reader','Current','required','unavailable'],
  azure:['Azure','Microsoft.Authorization/roleAssignments/read','Current','policy','unavailable'],
  teams:['Microsoft Teams','Resource visibility','Current','policy','available'],
  sharing:['SharePoint Online / OneDrive','Resource permissions','Current','policy','available'],
  mfa:['Entra P1 / P2','Reports Reader','Registration report','required','available'],
  defaults:['Microsoft Entra ID','Policy read access','Current','required','unavailable'],
  sites:['SharePoint Online','Resource visibility / SharePoint Administrator','Current','policy','available'],
  licenses:['Microsoft Entra ID','Directory Readers','Current','required','unavailable']
};
export const cards = [
  ['multiSuccess','signins',r=>signSummary(r.filter(x=>x.result==='success')).length],
  ['multiFailure','signins',r=>signSummary(r.filter(x=>x.result==='failure')).length],
  ['failed','signins',r=>r.filter(x=>x.result==='failure').length],
  ['stale','inactive',r=>r.filter(x=>x.days>=90 && x.days!==null).length],
  ['unrecorded','inactive',r=>r.filter(x=>x.basis==='unrecorded').length],
  ['externalForward','forwarding',r=>r.filter(x=>x.direction==='external' && x.enabled!==false && ['mailbox','inbox','transport'].includes(x.route)).length],
  ['internalForward','forwarding',r=>r.filter(x=>x.direction==='internal' && x.enabled!==false && ['mailbox','inbox','transport'].includes(x.route)).length],
  ['smtp','legacy',r=>unique(r.filter(x=>x.protocol==='SMTP' && Number(x.success)>0).map(x=>x.upn?.toLowerCase())).length],
  ['basic','legacy',r=>unique(r.filter(x=>x.authentication==='Basic' && Number(x.success)>0).map(x=>x.upn?.toLowerCase())).length],
  ['admins','roles',r=>unique(r.map(x=>x.principalId || x.upn)).length],
  ['globalAdmin','roles',r=>unique(r.filter(isGlobalAdmin).map(x=>x.principalId || x.upn)).length],
  ['publicTeams','teams',r=>r.filter(x=>x.visibility?.toLowerCase()==='public').length],
  ['orgSites','sites',r=>r.some(x=>typeof x.organizationWide==='boolean') ? r.filter(x=>x.organizationWide===true).length : null],
  ['externalSites','sharing',r=>unique(r.filter(x=>x.external===true).map(x=>x.site)).length],
  ['externalItems','sharing',r=>unique(r.filter(x=>x.external===true).map(x=>x.itemId || (x.path && x.path+'/'+x.name))).length],
  ['anonymous','sharing',r=>r.filter(x=>x.linkType==='anonymous').length],
  ['noExpiry','sharing',r=>r.filter(x=>x.external===true && x.expiryState==='noExpiry').length],
  ['notRegistered','mfa',r=>r.filter(x=>x.registered===false).length],
  ['mfaReview','mfa',r=>r.filter(x=>x.protection==='needsReview').length]
];
const query = params => '?' + new URLSearchParams(params);
const globalAdminId='62e90394-69f5-4237-9190-012177145e10';
export const isGlobalAdmin = row => row.roleId?.toLowerCase()===globalAdminId ||
  row.roleDefinitionId?.toLowerCase()===globalAdminId || row.role==='Global Administrator';
async function listAssignments(api,path,signal,progress,expansions){
  for(const expand of expansions){
    try{return await api.list(path+query({$expand:expand}),signal,progress);}
    catch(error){
      if(error.rows||![400,501].includes(error.status)||['license','permission','consent'].includes(statusOf(error)))throw error;
    }
  }
  return api.list(path,signal,progress);
}
async function roleAssignments(api,path,signal,progress){
  const outcome=await collect(()=>listAssignments(api,path,signal,progress,['principal']),{status:'partial',scope:'directRoles'});
  if(!outcome.rows.length)return outcome;
  const definitions=await collect(()=>api.list('/roleManagement/directory/roleDefinitions',signal));
  const byId=new Map(definitions.rows.map(row=>[row.id?.toLowerCase(),row]));
  outcome.rows=outcome.rows.map(row=>{
    const definition=byId.get(row.roleDefinitionId?.toLowerCase());
    const roleId=definition?.templateId||row.roleDefinitionId;
    return {id:row.id,roleId,roleDefinitionId:row.roleDefinitionId,
      role:definition?.displayName||(roleId?.toLowerCase()===globalAdminId?'Global Administrator':null),
      description:definition?.description,name:row.principal?.displayName,upn:row.principal?.userPrincipalName,
      principalId:row.principalId||row.principal?.id,type:row.principal?.['@odata.type'],
      scope:row.directoryScopeId||row.appScopeId,assignment:'direct'};
  });
  if(!outcome.error&&definitions.error){
    outcome.error=definitions.error;
    outcome.diagnostic=definitions.diagnostic;
  }
  return outcome;
}
async function pimAssignments(id,api,path,signal,progress){
  const outcome=await collect(()=>listAssignments(api,path,signal,progress,['principal,roleDefinition','principal']),{scope:'pimScope'});
  outcome.rows=outcome.rows.map(row=>({
    id:row.id,role:row.roleDefinition?.displayName||(isGlobalAdmin(row)?'Global Administrator':null),
    roleId:row.roleDefinitionId,principalId:row.principalId||row.principal?.id,
    name:row.principal?.displayName,upn:row.principal?.userPrincipalName,type:row.principal?.['@odata.type'],
    scope:row.directoryScopeId||row.appScopeId,assignment:row.assignmentType||(id==='pimEligible'?'Eligible':'Active'),
    membership:row.memberType,first:iso(row.startDateTime),end:iso(row.endDateTime)
  }));
  return outcome;
}
export function sharingDiscovery(api, kind, item, signal) {
  if(kind==='sites')return api.list('/sites'+query({search:item||'*'}),signal);
  if(kind==='drives')return api.list('/sites/'+encodeURIComponent(item.id)+'/drives'+query({$select:'id,name'}),signal);
  const drive='/drives/'+encodeURIComponent(item.driveId);
  if(kind==='root')return api.request(drive+'/root'+query({$select:'id,name'}),signal);
  return api.list(drive+'/items/'+encodeURIComponent(item.id)+'/children'+query({$select:'id,name,folder,remoteItem'}),signal)
    .then(items=>items.filter(child=>child.folder&&!child.remoteItem));
}
async function normalized(api, path, signal, progress, mapper) {
  try { return (await api.list(path,signal,progress)).map(mapper); }
  catch (error) { if (error.rows) error.rows = error.rows.map(mapper); throw error; }
}
export function protocolRows(events) {
  return [...Map.groupBy(events.filter(r=>/smtp|pop|imap|exchange activesync|exchange web services|other clients/i.test(r.client||'')),
    r=>JSON.stringify([r.upn,r.client,r.auth])).values()].map(rows=>{
    const r=[...rows].sort((a,b)=>(b.date||'').localeCompare(a.date||''))[0];
    const p=r.client;
    return {name:r.name,upn:r.upn,protocol:/smtp/i.test(p)?'SMTP':/pop/i.test(p)?'POP':/imap/i.test(p)?'IMAP':p,
      client:p,authentication:r.auth?.toLowerCase()==='ropc'?'ROPC':r.auth?.toLowerCase()==='oauth2'?'OAuth 2.0':null,
      success:rows.filter(x=>x.result==='success').length,failure:rows.filter(x=>x.result==='failure').length,
      last:r.date,country:r.country,ip:r.ip,details:rows};
  });
}
export async function fetchFeature(id, api, options) {
  const {signal, progress, input = {}} = options;
  const path=features[id].path;
  if (id==='signins'||id==='legacy') {
    const range=parseRange(input);
    const outcome=await collect(()=>normalized(api,path+query({
      $filter:'createdDateTime ge '+range.from+' and createdDateTime le '+range.to
    }),signal,progress,signIn),{range,status:'partial',scope:'interactiveScope'});
    const dates=outcome.rows.map(x=>x.date).filter(Boolean).sort();
    if(dates.length)outcome.observedRange={from:dates[0],to:dates.at(-1)};
    if(id==='legacy') outcome.rows=protocolRows(outcome.rows);
    return outcome;
  }
  if (id==='inactive') return collect(()=>normalized(api,path+query({
    $select:'id,displayName,userPrincipalName,mail,createdDateTime,accountEnabled,userType,assignedLicenses,signInActivity',$top:500
  }),signal,progress,row=>userActivity(row)),{scope:'directoryUsers'});
  if (id==='mfa') return collect(()=>normalized(api,path,signal,progress,mfa),{scope:'registrationOnly'});
  if (id==='defaults') return collect(async()=>{
    const policy=await api.request(path,signal);
    return [{id:policy.id,name:policy.displayName,description:policy.description,enabled:policy.isEnabled}];
  },{scope:'tenantPolicy'});
  if (id==='teams') return collect(()=>normalized(api,path+query({$select:'id,displayName,description,visibility'}),
    signal,progress,r=>({id:r.id,name:r.displayName,description:r.description,visibility:r.visibility})),
    {status:'partial',scope:'teamsScope'});
  if (id==='sites') return collect(()=>normalized(api,path,signal,progress,
    r=>({id:r.id,name:r.displayName,url:r.webUrl,created:iso(r.createdDateTime),last:iso(r.lastModifiedDateTime)})),
    {status:'partial',scope:'sitesScope'});
  if (id==='azure') return collect(async()=>{
    const subscriptions=await api.list('/subscriptions?api-version=2022-12-01',signal);
    const rows=[];
    let incomplete=false;
    for(const item of subscriptions){
      if(signal.aborted){incomplete=true;break;}
      if(!/^[\da-f-]{36}$/i.test(item.subscriptionId)) {incomplete=true;continue;}
      const base='/subscriptions/'+item.subscriptionId;
      let entries;
      try { entries=await api.list(base+'/providers/Microsoft.Authorization/roleAssignments?api-version=2022-04-01',signal); }
      catch(error){incomplete=true;entries=error.rows||[];}
      for(const r of entries) rows.push({id:r.id,subscription:item.displayName,principalId:r.properties?.principalId,
        type:r.properties?.principalType,roleId:r.properties?.roleDefinitionId,scope:r.properties?.scope,
        created:iso(r.properties?.createdOn),createdBy:r.properties?.createdBy});
      progress(rows.length);
    }
    if(incomplete)throw Object.assign(new Error('Partial subscriptions'),{rows,status:signal.aborted?undefined:503});
    return rows;
  },{source:'Azure ARM',status:'partial',scope:'azureScope'});
  if (id==='sharing') {
    const valid=/^[\w!.-]{1,220}$/;
    if(!valid.test(input.driveId||'')||!valid.test(input.itemId||'')||['.','..'].some(x=>[input.driveId,input.itemId].includes(x)))
      throw new Error('invalidImport');
    const itemPath='/drives/'+encodeURIComponent(input.driveId)+'/items/'+encodeURIComponent(input.itemId);
    const outcome=await collect(async()=>{
      const selection=query({$select:'id,name,parentReference,folder,file'});
      const initial=await api.request(itemPath+selection,signal);
      const queue=[initial], scanned=new Set(), rows=[], errors=[];
      for(let i=0;i<queue.length&&i<1000&&!signal.aborted;i++){
        const item=queue[i];
        if(!item.id||scanned.has(item.id))continue;
        scanned.add(item.id);
        const path='/drives/'+encodeURIComponent(input.driveId)+'/items/'+encodeURIComponent(item.id);
        const permissions=await api.list(path+'/permissions',signal).catch(error=>{
          errors.push({id:item.id,name:item.name,scanStatus:'permissionError'});return error.rows||[];
        });
        rows.push(...permissions.map(p=>{
        const expires=iso(p.expirationDateTime);
        const hasExpiry=Object.hasOwn(p,'expirationDateTime');
        const anonymous=p.link?.scope==='anonymous';
        return {id:item.id+'/'+p.id,itemId:item.id,name:item.name,path:item.parentReference?.path,
          site:input.target?.site,library:input.target?.library,
          roles:p.roles?.join(', '),linkType:p.link?.scope,external:anonymous?true:p.link?.scope==='organization'?false:null,
          recipient:anonymous?'匿名・リンク保有者':p.grantedToV2?.user?.displayName,
          inheritance:p.inheritedFrom?'inherited':null,expiry:expires,expiryState:!p.link?'direct':
            expires?(Date.parse(expires)<Date.now()?'expired':'set'):hasExpiry&&p.expirationDateTime===null?'noExpiry':'unknown'};
        }));
        if(input.recursive&&item.folder&&!signal.aborted){
          const children=await api.list(path+'/children'+selection,signal).catch(error=>{
            errors.push({id:item.id,name:item.name,scanStatus:'childrenError'});return error.rows||[];
          });
          queue.push(...children);
        }
        progress(scanned.size);
      }
      for(const pending of queue.filter(item=>!scanned.has(item.id)))
        errors.push({id:pending.id,name:pending.name,scanStatus:'notScanned'});
      return [...rows,...errors];
    },{status:'partial',scope:'itemScope'});
    if(signal.aborted&&outcome.rows.length)outcome.error='cancelled';
    return outcome;
  }
  if (id==='roles') return roleAssignments(api,path,signal,progress);
  if (id==='pimActive'||id==='pimEligible')return pimAssignments(id,api,path,signal,progress);
  if (id==='licenses') return collect(()=>normalized(api,path,signal,progress,
    r=>({id:r.skuId,name:r.skuPartNumber,status:r.capabilityStatus,assigned:r.consumedUnits,
      plans:r.servicePlans?.filter(x=>x.provisioningStatus==='Success').map(x=>x.servicePlanName).join(', ')})));
  return result([],{status:'unavailable'});
}
const aliases = {
  upn:['user principal name','userprincipalname','ユーザー プリンシパル名','ユーザープリンシパル名','ユーザー名','username','sender address'],
  name:['display name','userdisplayname','表示名','ユーザー表示名','ユーザー','user'],date:['date','createddatetime','日時','日付 (utc)','date (utc)','日付','report refresh date','レポート更新日'],
  country:['country','country or region','国','国または地域','国/地域'],city:['city','市区町村','都市'],ip:['ip address','ipaddress','ip アドレス','ipアドレス'],
  code:['sign-in error code','error code','status.errorcode','サインイン エラー コード','サインインのエラー コード','エラー コード'],
  result:['status','sign-in status','状態','サインイン状態'],id:['request id','sign-in id','要求 id','リクエスト id'],
  app:['application','appdisplayname','アプリケーション'],client:['client app','clientappused','クライアント アプリ'],
  userId:['user id','ユーザー id'],userType:['user type','ユーザー タイプ'],
  deviceId:['device id','デバイス id'],browser:['ブラウザー'],os:['operating system','オペレーティング システム'],
  managed:['is managed','マネージド'],compliant:['is compliant','準拠している'],
  auth:['authentication protocol','認証プロトコル'],mfa:['authentication requirement','認証の要件'],
  ca:['conditional access','条件付きアクセス'],error:['failure reason','エラーの理由'],
  sent:['send count','sent count','送信数','送信件数'],received:['receive count','received count','受信数','受信件数'],
  read:['read count','閲覧数','閲覧件数'],last:['last activity date','最終アクティビティ日','last successful sign-in'],
  period:['report period','レポート期間'],registered:['is mfa registered','ismfaregistered','mfa 登録済み'],
  capable:['is mfa capable','ismfacapable'],methods:['methods registered','methodsregistered','登録済みの方法'],
  protocol:['protocol','プロトコル'],authentication:['authentication','authentication type','認証の種類'],
  tls:['tls version','tlsversion','tls バージョン'],count:['message count','sent messages','messages sent','メッセージ数'],
  sourceAddress:['sender','forwarding source','転送元'],destination:['recipient','forwarding address','転送先']
};
const fields = {
  signins:'id userId name upn date country city ip code result app client interactive accountEnabled userType os browser deviceId managed compliant auth mfa ca error risk',
  inactive:'id name upn email created last interactive nonInteractive days accountEnabled userType licenses basis',
  forwarding:'id name sourceAddress destination direction route action enabled priority conditions exceptions delivery rule type date count',
  legacy:'id name upn protocol client authentication success failure last country ip tls count smtpEnabled popEnabled imapEnabled effective',
  mail:'name upn email sent received read last date period',roles:'id roleId role description name upn principalId type scope assignment end',
  teams:'id name description visibility archived created',sites:'id name url created last organizationWide owner type groupId sharingCapability storageMB',
  sharing:'id service site library path itemId name recipient domain linkType expiry expiryState external roles inheritance',
  mfa:'id name upn admin userType registered capable methods date'
};
const boolFields=new Set('interactive accountEnabled managed compliant enabled delivery smtpEnabled popEnabled imapEnabled organizationWide external admin registered capable archived'.split(' '));
const numericFields=new Set('sent received read period days code priority success failure count storageMB'.split(' '));
export function importRows(id, rawRows, mapping = {}) {
  if (!fields[id]) throw new Error('invalidImport');
  return rawRows.map(raw=>{
    const input=Object.fromEntries(Object.entries(raw).map(([key,val])=>[key.trim().toLowerCase(),val]));
    const r={};
    for(const field of fields[id].split(' ')) {
      const source=mapping[field] ? [mapping[field].toLowerCase()] : [field.toLowerCase(),...(aliases[field]||[])];
      const value=source.map(key=>input[key]).find(v=>v != null && String(v).trim()!=='');
      if(value===undefined) continue;
      const s=String(value).trim();
      r[field]=boolFields.has(field) ? /^(true|yes|1|はい|有効)$/i.test(s)?true:/^(false|no|0|いいえ|無効)$/i.test(s)?false:null
        : numericFields.has(field)?Number.isFinite(Number(s))?Number(s):null : s;
      if(field==='date'&&source.some(key=>/\(utc\)/i.test(key)&&input[key]===value)&&
        /^\d{4}[-/]\d\d[-/]\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(s))r[field]=s.replaceAll('/','-').replace(' ','T')+'Z';
    }
    if (id==='signins') {
      const location=String(input.location||input['場所']||'').split(/[,、，]/u).map(part=>part.trim());
      if(location.length>=2&&/^[a-z]{2}$/i.test(location.at(-1))){
        r.country ||= location.at(-1);
        r.city ||= location[0];
      }
      const signed=String(r.result||'').toLowerCase();
      const code=r.code ?? (/^(success|成功)$/.test(signed)?0:/^(failure|failed|失敗)$/.test(signed)?-1:null);
      return signIn({id:r.id,userId:r.userId,userDisplayName:r.name,userPrincipalName:r.upn,createdDateTime:r.date,
        location:{countryOrRegion:r.country,city:r.city},ipAddress:r.ip,appDisplayName:r.app,clientAppUsed:r.client,
        isInteractive:r.interactive,accountEnabled:r.accountEnabled,userType:r.userType,
        deviceDetail:{operatingSystem:r.os,browser:r.browser,deviceId:r.deviceId,isManaged:r.managed,isCompliant:r.compliant},
        authenticationProtocol:r.auth,authenticationRequirement:r.mfa,conditionalAccessStatus:r.ca,riskLevelAggregated:r.risk,
        status:{errorCode:code,failureReason:r.error}});
    }
    for(const key of ['last','created','date','expiry','end']) if(r[key]) r[key]=iso(r[key]);
    if(id==='inactive') {
      r.basis=r.last?'lastSuccess':r.basis==='unrecorded'?'unrecorded':'unavailable';
      r.days=r.last?Math.floor((Date.now()-Date.parse(r.last))/86400000):null;
    }
    if(id==='mail') {
      r.total=r.sent!=null&&r.received!=null?r.sent+r.received:null;
      r.average=r.sent!=null&&r.period>0?Math.round(r.sent/r.period*100)/100:null;
    }
    if(id==='mfa') r.protection='needsReview';
    return r;
  }).filter(r=>id==='signins'?r.date&&(r.upn||r.userId):Object.values(r).some(v=>v!==null&&v!==undefined)&&
    (id!=='mfa'||r.upn||r.id)&&(id!=='inactive'||r.upn||r.id));
}
export function mergeRows(id, rows) {
  return dedupe(rows,r=>r.id || JSON.stringify(id==='signins'
    ? [r.upn?.toLowerCase(),r.date,r.ip,r.app,r.client,r.code] : Object.entries(r).sort()));
}
export const batchCsvFiles = {
  forwarding:['exchange','forwarding.csv'],
  legacy:['exchange','legacy.csv'],
  sites:['sharepoint','sites.csv']
};
export async function readAuditCsv(id, files, tenantId, parse, mapping = {}, {interactive = false} = {}) {
  const rows=[];
  for(const file of files){
    if(file.size>50*1024*1024||interactive&&!/^InteractiveSignIns_.+\.csv$/i.test(file.name))
      throw new Error(interactive?'signInCsvInvalid':'inputError');
    const parsed=parse(await file.text(),{header:true,skipEmptyLines:'greedy'});
    if(parsed.errors.length)throw new Error(interactive?'signInCsvInvalid':'inputError');
    for(const entry of parsed.data)for(const [key,value] of Object.entries(entry)){
      if(/^(tenant[ _]?id|テナント[ _]?id)$/i.test(key.trim())&&value&&String(value).trim().toLowerCase()!==tenantId)
        throw new Error('csvTenantMismatch');
    }
    for(const row of importRows(id,parsed.data,mapping))rows.push(interactive?{...row,interactive:true}:row);
  }
  if(!rows.length)throw new Error('csvNoRows');
  return rows;
}
export function csvOutcome(id, rows, source = 'CSV', scope = 'csvScope'){
  const merged=mergeRows(id,rows);
  const dates=id==='signins'?merged.map(row=>row.date).filter(Boolean).sort():[];
  return result(merged,{status:'partial',source,scope,range:dates.length?{from:dates[0],to:dates.at(-1)}:null});
}
export async function readBatchCsv(files, tenantId, parse) {
  const paths=new Map();
  for(const file of files) {
    const relative=file.webkitRelativePath.split('/').slice(1).join('/').toLowerCase();
    if(!relative||paths.has(relative))throw new Error('Invalid batch directory');
    paths.set(relative,file);
  }
  async function read(file) {
    if(file.size>50*1024*1024)throw new Error('CSV size');
    const text=await file.text();
    if(!text.replace(/^\uFEFF/,'').trim())return [];
    const parsed=parse(text,{header:true,skipEmptyLines:'greedy'});
    if(parsed.errors.length||!parsed.meta.fields.includes('TenantId')||
      parsed.data.some(row=>row.TenantId?.trim().toLowerCase()!==tenantId))throw new Error('Invalid CSV or tenant');
    return parsed.data;
  }
  const summary=paths.get('collection-status.csv');
  if(!summary)throw new Error('Missing collection-status.csv');
  const services=new Map((await read(summary)).map(row=>[row.Service?.toLowerCase(),row.Status]));
  if(!services.size)throw new Error('Empty collection status');
  const outcomes={};
  for(const [id,[service,name]] of Object.entries(batchCsvFiles)){
    const file=paths.get(service+'/'+name);
    if(!file)continue;
    if(!['Completed','Partial','Failed'].includes(services.get(service)))throw new Error('Missing service status');
    const outcome=result(mergeRows(id,importRows(id,await read(file))),{
      status:'partial',source:'PowerShell CSV',scope:id==='legacy'?'batchConfigScope':'batchCsvScope',
      error:services.get(service)==='Failed'?'unavailable':services.get(service)==='Partial'?'partial':''
    });
    outcome.time=new Date(file.lastModified||summary.lastModified).toISOString();
    outcomes[id]=outcome;
  }
  if(!Object.keys(outcomes).length)throw new Error('No audit CSVs');
  return outcomes;
}
export function demo() {
  const now=Date.now(), ago=(hours)=>new Date(now-hours*3600000).toISOString();
  const person=(n)=>({name:['高橋 玲奈','Morgan Lee','佐藤 直樹','林 佳'][n],upn:['reina','morgan','naoki','jia'][n]+'@monja.example'});
  const s=(n,i,country,result,city,ip)=>({id:'demo-'+i,...person(n),date:ago(i*3),country,result,city,ip,app:'Microsoft 365',client:'Browser',accountEnabled:true,interactive:true,code:result==='success'?0:50126,reason:result==='success'?'success':'credentials'});
  const events=[s(0,1,'JP','success','Tokyo','192.0.2.10'),s(0,2,'SG','success','Singapore','198.51.100.25'),
    s(0,3,'JP','success','Tokyo','192.0.2.11'),s(1,4,'DE','failure','Frankfurt','203.0.113.24'),
    s(1,5,'US','failure','Seattle','198.51.100.40'),s(1,6,'JP','success','Osaka','192.0.2.21'),
    s(2,7,'JP','success','Tokyo','192.0.2.90'),s(3,8,null,'failure',null,'203.0.113.70')];
  return Object.fromEntries(Object.entries({
    signins:events,inactive:[{...person(2),days:128,last:ago(128*24),basis:'lastSuccess',accountEnabled:true,userType:'Member'},
      {...person(3),days:null,basis:'unrecorded',accountEnabled:true,userType:'Guest'}],
    forwarding:[{...person(0),sourceAddress:person(0).upn,destination:'archive@external.example',direction:'external',action:'forward',route:'inbox',enabled:true}],
    legacy:[{...person(1),protocol:'SMTP',authentication:'OAuth 2.0',success:8,failure:1,last:ago(18)}],
    mail:[{...person(0),sent:142,received:235,total:377,read:198,period:7,average:20.29,date:ago(24),last:ago(24)}],
    roles:[{...person(0),principalId:'demo-user-1',role:'Global Administrator',assignment:'direct',scope:'/'}],
    teams:[{id:'demo-team-1',name:'経営企画',visibility:'public',archived:false,created:ago(500)},{id:'demo-team-2',name:'情シス運用',visibility:'private',archived:false,created:ago(200)}],
    sites:[{id:'demo-site-1',name:'部門ポータル',organizationWide:true}],
    sharing:[{id:'demo-link-1',itemId:'demo-file-1',service:'SharePoint',site:'部門ポータル',library:'Documents',path:'/共有',name:'月次資料.xlsx',external:true,linkType:'anonymous',expiryState:'noExpiry',roles:'read'}],
    mfa:[{...person(0),admin:true,registered:false,capable:false,protection:'needsReview'},{...person(1),registered:true,capable:true,methods:'microsoftAuthenticatorPush',protection:'needsReview'}]
  }).map(([id,rows])=>[id,result(rows,{source:'DEMO',range:id==='signins'?parseRange({now}):null,scope:'demo'})]));
}
