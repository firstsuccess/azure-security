const encoding=new TextEncoder();
const decoding=new TextDecoder();
const rounds=600000;
const magic=encoding.encode('MONJA-AUDIT-1\n');
async function key(password,salt){
  const raw=await crypto.subtle.importKey('raw',encoding.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:rounds},raw,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function protect(snapshot,password){
  if(password.length<12)throw new Error('Passphrase too short');
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},
    await key(password,salt),encoding.encode(JSON.stringify(snapshot)));
  const packed=new Uint8Array(magic.length+salt.length+iv.length+encrypted.byteLength);
  packed.set(magic);packed.set(salt,magic.length);packed.set(iv,magic.length+16);packed.set(new Uint8Array(encrypted),magic.length+28);
  return packed;
}
export async function openSnapshot(packed,password,tenantId){
  if(packed.length<magic.length+44||packed.length>50*1024*1024||!magic.every((x,i)=>packed[i]===x))throw new Error('Invalid snapshot');
  const salt=packed.slice(magic.length,magic.length+16);
  const iv=packed.slice(magic.length+16,magic.length+28);
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:magic},
    await key(password,salt),packed.slice(magic.length+28));
  const payload=JSON.parse(decoding.decode(clear));
  if(payload.tenantId!==tenantId||!payload.metrics||typeof payload.metrics!=='object')throw new Error('Invalid tenant');
  return payload;
}
export function changes(previous,current){
  return Object.keys(current.metrics).map(metric=>{
    const before=previous.metrics[metric];
    const after=current.metrics[metric];
    return {metric,before:before?.count??null,after:after?.count??null,
      comparable:before?.status==='ok'&&after?.status==='ok'&&typeof before.count==='number'&&typeof after.count==='number',
      delta:before?.status==='ok'&&after?.status==='ok'&&typeof before.count==='number'&&typeof after.count==='number'?after.count-before.count:null};
  });
}
