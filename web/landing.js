const publicPath=document.querySelector('meta[name="public-counter-path"]')?.content;
if(location.protocol==='https:' && publicPath && location.pathname===publicPath){
  const endpoint=new URL('/api/counter.php',location.origin);
  endpoint.searchParams.set('app','azure-security');
  try{
    const response=await fetch(endpoint,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
    const data=response.ok?await response.json():null;
    if(Number.isSafeInteger(data?.count)&&data.count>=0&&(data.app===undefined||data.app==='azure-security'))
      document.getElementById('visits').textContent=String(data.count);
  }catch{/* Counter remains unavailable. */}
}
