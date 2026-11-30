export const graphRoot = 'https://graph.microsoft.com/v1.0';
export const armRoot = 'https://management.azure.com';
const safeCode = value=>typeof value==='string'&&/^[a-z0-9_.-]{1,100}$/i.test(value);
const safeRequestId = value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function graphErrorMetadata(error,response){
  const codes=[];
  let requestId=response.headers.get('request-id');
  for(let detail=error,depth=0;detail&&depth<6;detail=detail.innerError||detail.innererror,depth++){
    codes.push(detail.code,detail.errorCode);
    if(!safeRequestId(requestId))requestId=detail['request-id'];
    if(typeof detail.message==='string'&&detail.message.trim().startsWith('{')){
      try{
        const parsed=JSON.parse(detail.message);
        const nested=parsed?.error||parsed;
        codes.push(nested?.code,nested?.errorCode);
      }catch{ /* Plain-text messages may contain personal information. */ }
    }
  }
  const recognized=codes.filter(safeCode);
  const code=recognized.findLast(value=>!/^unknownerror$/i.test(value))||recognized[0]||'';
  return {code,requestId:safeRequestId(requestId)?requestId:''};
}
export function errorDiagnostic(error){
  const code=[error.code,error.errorCode,error.subError].find(safeCode);
  const http=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?'HTTP '+error.status:'';
  const requestId=safeRequestId(error.requestId)?'Request ID '+error.requestId:'';
  return [http,code,requestId].filter(Boolean).join(' · ');
}
export function statusOf(error) {
  if (error.name === 'AbortError') return 'cancelled';
  const code = [error.code,error.errorCode,error.subError].filter(Boolean).join(' ');
  if (/license|licence|premium/i.test(code)) return 'license';
  if (/consent|interaction_required|login_required|no_tokens_found|refresh_token_expired/i.test(code)) return 'consent';
  if ([401, 403].includes(error.status)||/DenyAppAccessPermissions|Authorization_RequestDenied|InsufficientPrivileges/i.test(code)) return 'permission';
  if ([429, 503].includes(error.status)) return 'throttled';
  return 'unavailable';
}
export function client(token, { root = graphRoot, fetcher = fetch } = {}) {
  const allowed = new URL(root);
  async function request(path, signal, format = 'json') {
    const url = new URL(path.startsWith('/') ? root + path : path);
    if (url.origin !== allowed.origin || url.username || url.password ||
        !url.pathname.startsWith(allowed.pathname.replace(/\/$/, '') + '/')) throw new Error('Invalid API URL');
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(60000);
      const response = await fetcher(url, {
        headers: { Authorization: 'Bearer ' + token },
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        redirect: format === 'text' ? 'follow' : 'error'
      });
      if ([429, 503, 504].includes(response.status) && attempt < 4) {
        const header = response.headers.get('Retry-After');
        const delay = header === null ? 1000 * 2 ** attempt : /^\d+$/.test(header)
          ? Number(header) * 1000 : Math.max(0, Date.parse(header) - Date.now());
        if (delay > 60000) throw Object.assign(new Error('Retry later'), {status: response.status});
        await new Promise((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, delay || 0);
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, {once: true});
        });
        continue;
      }
      if (response.ok) return format === 'text' ? response.text() : response.json();
      const body = await response.json().catch(() => ({}));
      throw Object.assign(new Error('API ' + response.status), {
        status: response.status,...graphErrorMetadata(body?.error,response)
      });
    }
  }
  async function list(path, signal, progress = () => {}) {
    const rows = [];
    const visited = new Set();
    while (path) {
      try {
        if (visited.has(path)) throw new Error('Repeated continuation');
        visited.add(path);
        const page = await request(path, signal);
        if (!Array.isArray(page.value)) throw new Error('Invalid page');
        rows.push(...page.value);
        progress(rows.length);
        path = page['@odata.nextLink'] ?? page.nextLink;
      } catch (error) {
        if (rows.length) throw Object.assign(new Error(error.message), {cause: error, rows, status: error.status, code: error.code});
        throw error;
      }
    }
    return rows;
  }
  return {request, list};
}
