import {statusOf,errorDiagnostic} from './graph.js';
export const day = 86400000;
export const iso = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
export const group = (rows, key) => {
  const map = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!map.has(value)) map.set(value, []);
    map.get(value).push(row);
  }
  return map;
};
export const unique = items => [...new Set(items.filter(Boolean))];
export const dedupe = (rows, key) => [...new Map(rows.map(row => [key(row), row])).values()];
export function signIn(row) {
  const rawCode = row.status?.errorCode;
  const code = rawCode == null || rawCode === '' || !Number.isFinite(Number(rawCode)) ? null : Number(rawCode);
  const device = row.deviceDetail || {};
  const reason = code === null ? 'unknown' : code === 0 ? 'success' : code === 50126 ? 'credentials'
    : code === 53003 || row.conditionalAccessStatus === 'failure' ? 'conditionalAccess'
    : [50074, 50076, 50079, 50072, 500121].includes(code) ? 'additionalAuth' : 'otherFailure';
  return {id: row.id, userId: row.userId, name: row.userDisplayName, upn: row.userPrincipalName,
    date: iso(row.createdDateTime), country: row.location?.countryOrRegion?.trim().toUpperCase() || null,
    city: row.location?.city, ip: row.ipAddress, app: row.appDisplayName, client: row.clientAppUsed,
    interactive: row.isInteractive, accountEnabled: row.accountEnabled, userType: row.userType,
    os: device.operatingSystem, browser: device.browser, deviceId: device.deviceId,
    managed: device.isManaged, compliant: device.isCompliant, auth: row.authenticationProtocol,
    mfa: row.authenticationRequirement, ca: row.conditionalAccessStatus, code, reason,
    error: row.status?.failureReason, risk: row.riskLevelAggregated === 'hidden' ? null : row.riskLevelAggregated,
    result: code === null ? 'unknown' : code === 0 ? 'success' : 'failure'};
}
export function signSummary(rows, minCountries = 2) {
  return [...group(rows.filter(r => r.userId || r.upn), r => r.upn?.toLowerCase() || r.userId).values()].map(items => {
    const sorted = [...items].sort((a,b) => (a.date || '').localeCompare(b.date || ''));
    const r = sorted.at(-1);
    const countries = unique(items.map(x => x.country));
    return {name: r.name, upn: r.upn, accountEnabled: r.accountEnabled, countryCount: countries.length,
      countries: countries.join(', '), cityCount: unique(items.map(x => x.city && x.country + '/' + x.city)).length,
      ipCount: unique(items.map(x => x.ip)).length, success: items.filter(x => x.result === 'success').length,
      failure: items.filter(x => x.result === 'failure').length, count: items.length,
      first: sorted.find(x => x.date)?.date, last: r.date, risk: unique(items.map(x => x.risk)).join(', '), details: sorted};
  }).filter(r => r.countryCount >= minCountries).sort((a,b) => b.count - a.count);
}
export function anomalies(rows, {countries = [], minutes = 60, failures = 5, admins = new Set()} = {}) {
  const byUser = signSummary(rows, 0);
  const shared = new Set([...group(rows.filter(r => r.ip && r.result === 'failure'), r => r.ip)]
    .filter(([, events]) => unique(events.map(r => r.upn?.toLowerCase() || r.userId)).length >= 2).map(([ip]) => ip));
  for (const row of byUser) {
    const flags = new Set();
    let previous;
    let streak = 0;
    for (const event of row.details) {
      if (shared.has(event.ip) && event.result === 'failure') flags.add('sharedIp');
      if (event.result === 'failure') streak++;
      else {
        if (event.result === 'success' && streak >= failures) flags.add('afterFailures');
        streak = 0;
      }
      if (event.result !== 'success' || !event.country) continue;
      if (countries.length && !countries.includes(event.country)) {
        flags.add('outsideCountries');
        if(admins.has(event.upn?.toLowerCase())||admins.has(event.userId))flags.add('administratorOutsideCountries');
      }
      if (previous?.date && event.date && previous.country !== event.country &&
          Date.parse(event.date) - Date.parse(previous.date) <= minutes * 60000) flags.add('rapidCountries');
      previous = event;
    }
    if (row.failure >= failures) flags.add('manyFailures');
    row.flags = [...flags].join(', ');
  }
  return byUser.filter(row => row.flags);
}
export function userActivity(row, now = Date.now()) {
  const activity = row.signInActivity || {};
  const last = iso(activity.lastSuccessfulSignInDateTime);
  return {id: row.id, name: row.displayName, upn: row.userPrincipalName, email: row.mail,
    created: iso(row.createdDateTime), last, interactive: iso(activity.lastSignInDateTime),
    nonInteractive: iso(activity.lastNonInteractiveSignInDateTime), days: last ? Math.floor((now - Date.parse(last)) / day) : null,
    accountEnabled: row.accountEnabled, userType: row.userType,
    licenses: row.assignedLicenses?.map(license => license.skuId).join(', '), basis: last ? 'lastSuccess' : 'unrecorded'};
}
export function mfa(row) {
  return {id: row.id, name: row.userDisplayName, upn: row.userPrincipalName, admin: row.isAdmin, userType: row.userType,
    registered: row.isMfaRegistered, capable: row.isMfaCapable, methods: row.methodsRegistered?.join(', '),
    protection: 'needsReview', date: iso(row.lastUpdatedDateTime)};
}
export function result(rows, {status = 'ok', source = 'Graph v1.0', range = null, scope = '', error = '', diagnostic = ''} = {}) {
  return {rows, status, source, range, scope, error, diagnostic, time: new Date().toISOString()};
}
export async function collect(work, metadata = {}) {
  try { return result(await work(), metadata); }
  catch (error) {
    const cause=error.cause||error;
    const status = statusOf(cause);
    return result(error.rows || [], {...metadata, status: error.rows?.length ? 'partial' : status, error: status,diagnostic:errorDiagnostic(cause)});
  }
}
export function parseRange({from, to, now = Date.now(), days = 7}) {
  const start = from ? Date.parse(from) : now - days * day;
  const end = to ? Date.parse(to) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end > now + 60000) throw new Error('invalidRange');
  return {from: new Date(start).toISOString(), to: new Date(end).toISOString()};
}
export function localDateTime(value, timezone) {
  if(!value) return '';
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(value))throw new Error('invalidRange');
  const full=value.length===16?value+':00':value;
  const baseline=Date.parse(full+'Z');
  if(!Number.isFinite(baseline))throw new Error('invalidRange');
  const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const wall=ms=>fmt.format(ms).replace(' ','T');
  const offsets=[-day,0,day].map(delta=>Date.parse(wall(baseline+delta)+'Z')-(baseline+delta));
  const matches=offsets.map(offset=>baseline-offset).filter(ms=>wall(ms)===full).sort((a,b)=>a-b);
  if(!matches.length)throw new Error('invalidRange');
  return new Date(matches[0]).toISOString();
}
