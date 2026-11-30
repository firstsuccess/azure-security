import {cards,features,sheets} from './data.js';
import {signSummary} from './audit.js';
export function safeCsv(value) {
  return typeof value==='string' && /^(?:[\t\r\n]|[\s\u0000-\u001f\uFEFF]*[=+\-@＝＋－＠])/u.test(value) ? "'"+value : value;
}
export function flat(row) {
  return Object.fromEntries(Object.entries(row).filter(([key,value])=>key!=='details'&&
    !/^(webUrl|sharingUrl|linkUrl|token)$/i.test(key)&&(value===null||typeof value!=='object')));
}
export function matrix(rows, metadata={}, format=(key,value)=>value) {
  const objects=rows.map(flat);
  const keys=[...new Set(objects.flatMap(Object.keys))].filter(key=>!(key in metadata));
  return [[...keys,...Object.keys(metadata)],...objects.map(row=>[
    ...keys.map(key=>format(key,row[key]??'')),...Object.values(metadata)
  ])];
}
export function save(name,content,type) {
  const url=URL.createObjectURL(new Blob([content],{type}));
  const link=document.createElement('a'); link.href=url; link.download=name; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function csv(rows,metadata,format) {
  const cells=matrix(rows,metadata,format).map(row=>row.map(safeCsv));
  save('monja-audit.csv','\uFEFF'+globalThis.Papa.unparse(cells),'text/csv;charset=utf-8');
}
export async function makeWorkbook(tables, format, Excel = globalThis.ExcelJS) {
  const book=new Excel.Workbook();
  for(const [name,rows,metadata] of tables){
    const sheet=book.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
    const values=matrix(rows,metadata,format);
    if(!values[0].length) continue;
    sheet.addRows(values);
    sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,values.length),column:values[0].length}};
    sheet.getRow(1).font={bold:true};
    sheet.columns.forEach((column,i)=>{column.width=Math.min(42,Math.max(15,String(values[0][i]).length+4));});
  }
  return book.xlsx.writeBuffer();
}
export async function xlsx(tables, format) {
  const buffer=await makeWorkbook(tables,format);
  save('monja-audit.xlsx',buffer,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
export function combined(data, metadata, title) {
  const tables=Object.fromEntries(sheets.map(s=>[s,[]]));
  const events=data.signins?.rows || [];
  tables.SignInSuccess=signSummary(events.filter(x=>x.result==='success'),0);
  tables.SignInFailure=signSummary(events.filter(x=>x.result==='failure'),0);
  for(const [id,f] of Object.entries(features)) if(f.sheet) tables[f.sheet]=data[id]?.rows || [];
  tables.AdminRoles=['roles','pimActive','pimEligible','azure'].flatMap(id=>(data[id]?.rows||[]).map(row=>({
    ...row,system:title(id),...metadata(data[id])
  })));
  tables.MFA=['mfa','defaults'].flatMap(id=>(data[id]?.rows||[]).map(row=>({...row,system:title(id),...metadata(data[id])})));
  tables.Summary=cards.map(([key,id,measure])=>{
    const outcome=data[id];
    const count=outcome?.rows.length||outcome?.status==='ok'?measure(outcome.rows):null;
    return {metric:title(key),count:outcome?.status==='partial'&&count===0?null:count,status:title(outcome?.status||'idle')};
  });
  tables.ScanStatus=Object.keys(features).map(id=>({feature:title(id),...metadata(data[id])}));
  return Object.entries(tables).map(([sheet,rows])=>{
    const id=Object.keys(features).find(key=>features[key].sheet===sheet) || (sheet.startsWith('SignIn')?'signins':null);
    const reportMetadata=metadata(data[id]);
    if(['AdminRoles','MFA','ScanStatus'].includes(sheet))return [sheet,rows,{tenant:reportMetadata.tenant,tenantId:reportMetadata.tenantId}];
    return [sheet,rows,reportMetadata];
  });
}
