import {pipeline} from 'node:stream/promises';
import {Readable,Transform} from 'node:stream';
export function reportLocation(value) {
  const url=new URL(value);
  if(url.origin!=='https://reports.office.com'||url.username||url.password||!url.pathname.startsWith('/data/download/'))throw new Error('Invalid report URL');
  return url;
}
export async function mailReport(req,res,days){
  const authorization=req.headers.authorization;
  if(!['7','30','90','180'].includes(days)||!/^Bearer [A-Za-z0-9._~-]{1,15000}$/.test(authorization||'')||req.headers['sec-fetch-site']!=='same-origin'){
    res.writeHead(400).end();return;
  }
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]);
  try{
    const first=await fetch("https://graph.microsoft.com/v1.0/reports/getEmailActivityUserDetail(period='D"+days+"')",{headers:{Authorization:authorization},redirect:'manual',signal});
    if(first.status!==302){
      const json=await first.json().catch(()=>({}));
      res.writeHead([401,403,429,503].includes(first.status)?first.status:502,{'Content-Type':'application/json'})
        .end(JSON.stringify({code:typeof json.error?.code==='string'?json.error.code.slice(0,100):''}));return;
    }
    const destination=reportLocation(first.headers.get('location'));
    await first.body?.cancel();
    const download=await fetch(destination,{redirect:'error',signal});
    if(!download.ok||!download.body)throw new Error('Download failed');
    let size=0;
    const limit=new Transform({transform(chunk,_enc,cb){size+=chunk.length;cb(size>50*1024*1024?new Error('Report too large'):null,chunk);}});
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8'});
    await pipeline(Readable.fromWeb(download.body),limit,res,{signal});
  }catch{
    if(!res.headersSent)res.writeHead(502).end();else res.destroy();
  }
}
