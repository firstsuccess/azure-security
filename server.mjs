import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mailReport } from './lib/mail-report.mjs';

const port = Number(process.env.PORT || 4387);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PORT');
const clientId = process.env.CLIENT_ID || '';
if (clientId && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(clientId)) throw new Error('Invalid CLIENT_ID');
const configuredTenantId = (process.env.AUDIT_TENANT_ID || '').trim().toLowerCase();
const auditTenantId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(configuredTenantId) ? configuredTenantId : '';
const files = new Map([
  ['/', ['web/index.html', 'text/html']],
  ['/landing.html', ['web/landing.html', 'text/html']],
  ['/landing.js', ['web/landing.js', 'text/javascript']],
  ['/redirect.html', ['web/redirect.html', 'text/html']],
  ['/app.js', ['web/app.js', 'text/javascript']],
  ['/audit.js', ['web/audit.js', 'text/javascript']],
  ['/graph.js', ['web/graph.js', 'text/javascript']],
  ['/data.js', ['web/data.js', 'text/javascript']],
  ['/i18n.js', ['web/i18n.js', 'text/javascript']],
  ['/reports.js', ['web/reports.js', 'text/javascript']],
  ['/snapshot.js', ['web/snapshot.js', 'text/javascript']],
  ['/styles.css', ['web/styles.css', 'text/css']],
  ['/vendor/msal.js', ['node_modules/@azure/msal-browser/lib/msal-browser.min.js', 'text/javascript']],
  ['/vendor/excel.js', ['node_modules/exceljs/dist/exceljs.min.js', 'text/javascript']],
  ['/vendor/csv.js', ['node_modules/papaparse/papaparse.min.js', 'text/javascript']]
]);
const localHosts = new Set(['localhost:' + port, '127.0.0.1:' + port]);
createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  const ancestors = path === '/redirect.html' ? "'self'" : "'none'";
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com https://management.azure.com; frame-src https://login.microsoftonline.com 'self'; frame-ancestors " + ancestors + "; base-uri 'none'; form-action 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!localHosts.has(req.headers.host) || req.headers['sec-fetch-site'] === 'cross-site' && path !== '/redirect.html') {
    res.writeHead(403).end(); return;
  }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  if (path === '/config.json') {
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({clientId,auditTenantId})); return;
  }
  if (path === '/mail-report') {
    await mailReport(req,res,new URLSearchParams(req.url.split('?')[1]).get('days')); return;
  }
  const file = files.get(path);
  if (!file) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(new URL(file[0], import.meta.url));
    res.writeHead(200, {'Content-Type': file[1] + '; charset=utf-8'}).end(body);
  } catch { res.writeHead(503).end(); }
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
