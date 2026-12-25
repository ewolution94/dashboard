// Production server, no dependencies. Two listeners, like Census:
// - the public port (the tunnel, then Cloudflare Access, which this server checks too): the page and
//   its API;
// - the internal port, on the `ewolution` network only and never published: the apps announce their
//   manifests there and read their values.
//
//   PORT=8080 INTERNAL_PORT=8081 DASHBOARD_DATA=/data node server/server.mjs
//
// The environment variables are in the README.

import { createHash } from 'node:crypto';
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createAccess } from './access.mjs';
import { createAppApi, createPageApi, json } from './api.mjs';
import { createDashboard } from './dashboard.mjs';
import { createAlerts } from './alerts.mjs';
import { createDeploys } from './deploys.mjs';
import { createNotes } from './notes.mjs';
import { createNotices } from './notices.mjs';
import { createCoffee } from './coffee.mjs';
import { createTexts } from './texts.mjs';
import { createErrors } from './errors.mjs';
import { bugReports, byHost, createFeedback, withHosts } from './feedback.mjs';
import { createGuard } from './guard.mjs';
import { EVERY_MS, RETRY_MS, createManifestReader, manifestSources } from './manifests.mjs';
import { openStore } from './store.mjs';

const env = process.env;
const portFlag = process.argv.indexOf('--port');
const PORT = Number(portFlag > -1 ? process.argv[portFlag + 1] : (env.PORT ?? 8080));
const INTERNAL_PORT = Number(env.INTERNAL_PORT ?? 8081);
const HOST = env.HOST ?? '0.0.0.0';
const DIST = path.resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const DATA = path.resolve(env.DASHBOARD_DATA ?? '/data');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.txt']);

// The build writes the pre-paint script (public/boot.js) into the page; the policy allows it by its hash.
const built = path.join(DIST, 'index.html');
const inline = [...(existsSync(built) ? readFileSync(built, 'utf8') : '').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=31536000',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'x-robots-tag': 'noindex',
  'content-security-policy': [
    "default-src 'self'",
    `script-src 'self' ${inline.join(' ')}`,
    // Svelte's style="" attributes; the shared elements use constructable stylesheets.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; '),
};

mkdirSync(DATA, { recursive: true });
const store = openStore(path.join(DATA, 'dashboard.db'));
const catalog = JSON.parse(readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
// Status and deploys come from Pulse and Census in Phase 8; until then a fixture file can stand in.
const opsFile = env.DASHBOARD_OPS ?? '';
const ops = () => {
  if (!opsFile) return {};
  try {
    return JSON.parse(readFileSync(opsFile, 'utf8'));
  } catch {
    return {};
  }
};
const dashboard = createDashboard(store, { catalog, ops });
// The landing can't announce its manifest (Caddy, no app server): Dashboard reads it (manifests.mjs).
const manifests = createManifestReader(dashboard, store, manifestSources(catalog, env.DASHBOARD_MANIFESTS));
const access = createAccess({ team: env.DASHBOARD_ACCESS_TEAM, aud: env.DASHBOARD_ACCESS_AUD });
// Dashboard changes every app: without Access it answers nothing but /healthz, unless it's asked to
// run open (locally, CI's smoke test: DASHBOARD_OPEN=1).
const open = env.DASHBOARD_OPEN === '1';
if (!access) console.warn(open ? 'Cloudflare Access is not checked (DASHBOARD_OPEN=1).' : 'Cloudflare Access is not set up (DASHBOARD_ACCESS_TEAM, DASHBOARD_ACCESS_AUD): refusing every request but /healthz.');
const guard = createGuard({ access, open });
// Feedback from the apps' visitors: only apps in the catalogue may relay it (plans/feedback.md).
const feedback = createFeedback(store.db, {
  known: (slug) => catalog.apps.some((a) => a.slug === slug),
  supported: (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true),
  onReport: (slug, report) => void alerts.report(slug, report),
});
feedback.prune();
// Census's internal port on the same network: the deploys beside the errors, and the Telegram
// messages (each bug report or idea as it comes in, the day's errors in the evening).
const census = env.DASHBOARD_CENSUS ?? 'http://census:4901';
const alerts = createAlerts({ url: census, digest: (since) => errors.digest(since) });
// Script errors from the same apps' pages, through the same script and path (plans/error-inbox.md).
const errors = createErrors(store.db, {
  apps: () => catalog.apps.map((a) => a.slug),
  known: (slug) => catalog.apps.some((a) => a.slug === slug),
  supported: (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true),
  byDefault: (slug) => catalog.apps.some((a) => a.slug === slug && a.errors === true),
  bugReports: (slug) => bugReports(feedback, slug),
});
errors.prune();
const deploys = createDeploys({ url: census });
// What's new's notes and the owner's corrections, kept and applied in Census (notes.mjs).
const notes = createNotes({ url: census });
// Update notices, shown once in the apps that take them, through the same script (notices.mjs).
const notices = createNotices(store.db, { apps: () => catalog.apps.filter((a) => a.notices).map((a) => a.slug), start: (slug) => catalog.apps.some((a) => a.slug === slug && a.notices === 'start') });
// The coffee row in the apps' settings, through the same script (coffee.mjs): off until switched on.
const coffee = createCoffee(store.db, { supported: (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true) });
// What the Feedback and Coffee rows say, where the owner worded them, the same way (texts.mjs).
const texts = createTexts(store.db);
// The feedback button's script, built beside the page (widget/feedback.ts) and relayed by every
// app's /_f.js; read once, then served with the hosts written in where the owner switched the button
// off, where error reports are on, the notices that are out, where the coffee row shows, and the rows' texts.
let builtWidget;
let served = { hosts: null, script: null };
function widget() {
  if (builtWidget === undefined) {
    try {
      builtWidget = readFileSync(path.join(DIST, 'widget', 'feedback.js'));
    } catch {
      builtWidget = null;
    }
  }
  if (!builtWidget) return null;
  const host = (slug) => catalog.apps.find((a) => a.slug === slug)?.host ?? [];
  const lists = { off: feedback.off().flatMap(host), errorsOn: errors.on().flatMap(host), notices: byHost(notices.live(), host), coffee: coffee.live(catalog.apps), texts: texts.state() };
  const key = JSON.stringify(lists);
  if (served.hosts !== key) served = { hosts: key, script: withHosts(builtWidget, lists) };
  return served.script;
}
const signedIn = new WeakMap();
const pageApi = createPageApi(dashboard, { who: (req) => signedIn.get(req) ?? null, feedback, errors, deploys, notes, notices, coffee, texts });
const appApi = createAppApi(dashboard, { feedback, errors, notices, widget });
const compressed = new Map();

async function resolveFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const file = path.join(DIST, path.normalize(decoded));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return null;
  try {
    const info = await stat(file);
    if (info.isFile()) return { file, size: info.size, mtime: info.mtime };
  } catch {}
  return null;
}

async function serveStatic(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  let entry = await resolveFile(pathname);
  // One document: / and every path without an extension (/family, /apps/yksi) get the page.
  if (!entry && !path.extname(pathname)) entry = await resolveFile('/index.html');
  if (!entry) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  const ext = path.extname(entry.file);
  const headers = {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'last-modified': entry.mtime.toUTCString(),
  };
  const accept = req.headers['accept-encoding'] ?? '';
  const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
  if (encoding && COMPRESSIBLE.has(ext) && entry.size < 8 * 1024 * 1024) {
    const key = `${entry.file}:${entry.mtime.getTime()}:${encoding}`;
    let body = compressed.get(key);
    if (!body) {
      const raw = await readFile(entry.file);
      body = encoding === 'br' ? zlib.brotliCompressSync(raw) : zlib.gzipSync(raw);
      compressed.set(key, body);
    }
    res.writeHead(200, { ...headers, 'content-encoding': encoding, 'content-length': body.length, vary: 'accept-encoding' });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': entry.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(entry.file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    let ok = false;
    try {
      ok = store.ping();
    } catch {}
    return res.writeHead(ok ? 200 : 503, { 'content-type': 'text/plain' }).end(ok ? 'ok' : 'database unavailable');
  }
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  try {
    const allowed = await guard(req);
    if (!allowed.ok) {
      if (req.url.startsWith('/api/')) return json(res, allowed.status, { error: allowed.text });
      res.writeHead(allowed.status, { 'content-type': 'text/plain; charset=utf-8' }).end(allowed.text);
      return;
    }
    if (allowed.email) signedIn.set(req, allowed.email);
    if (await pageApi(req, res)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    await serveStatic(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end('Internal error');
    else res.destroy();
  }
});

// The apps' side: the config channel, feedback relayed from their visitors, and a health check.
const internal = http.createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    if (await appApi(req, res)) return;
    json(res, 404, { error: 'not-found' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
    else res.destroy();
  }
});

// A nightly copy of every manifest and value in /data/snapshots, the last 30 kept: a way back if the
// database is lost, and something a session can pull into the workspace repo.
const SNAPSHOTS = path.join(DATA, 'snapshots');
function snapshot() {
  try {
    mkdirSync(SNAPSHOTS, { recursive: true });
    const name = `dashboard-${new Date().toISOString().slice(0, 10)}.json`;
    writeFileSync(path.join(SNAPSHOTS, `${name}.tmp`), JSON.stringify(dashboard.snapshot(), null, 1));
    renameSync(path.join(SNAPSHOTS, `${name}.tmp`), path.join(SNAPSHOTS, name));
    const old = readdirSync(SNAPSHOTS).filter((f) => /^dashboard-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(0, -30);
    for (const file of old) rmSync(path.join(SNAPSHOTS, file));
  } catch (err) {
    console.error(`snapshot: ${err.message}`);
  }
}
let nightly;
function scheduleSnapshot() {
  const next = new Date();
  next.setHours(3, 30, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  nightly = setTimeout(() => {
    snapshot();
    try {
      const gone = feedback.prune();
      if (gone) console.log(`feedback: ${gone} closed items past 180 days removed`);
    } catch (err) {
      console.error(`feedback prune: ${err.message}`);
    }
    try {
      const gone = errors.prune();
      if (gone.occurrences || gone.groups) console.log(`errors: ${gone.occurrences} occurrences past 30 days and ${gone.groups} groups quiet for 90 removed`);
    } catch (err) {
      console.error(`errors prune: ${err.message}`);
    }
    scheduleSnapshot();
  }, next.getTime() - Date.now());
  nightly.unref();
}
scheduleSnapshot();

// The day's errors on Telegram, once in the evening (server/alerts.mjs). Local time, as the nightly
// job above: the container runs on Europe/Berlin. DASHBOARD_DIGEST_AT moves it (HH:MM).
const [digestHour, digestMinute] = (/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(env.DASHBOARD_DIGEST_AT ?? '') ?? [, '19', '00']).slice(1).map(Number);
let evening;
function scheduleDigest() {
  const next = new Date();
  next.setHours(digestHour, digestMinute, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  evening = setTimeout(() => {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    alerts.sendDigest(since.toISOString()).then(({ sent }) => sent && console.log("errors: the day's message went to Census"));
    scheduleDigest();
  }, next.getTime() - Date.now());
  evening.unref();
}
scheduleDigest();
let rereading;
function readManifests() {
  manifests.readAll().then((results) => {
    rereading = setTimeout(readManifests, Object.values(results).includes('failed') ? RETRY_MS : EVERY_MS);
    rereading.unref();
  });
}
readManifests();

// Docker stops containers with SIGTERM, which Node ignores as PID 1 unless handled.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    clearTimeout(nightly);
    clearTimeout(evening);
    clearTimeout(rereading);
    let open = 2;
    const done = () => --open === 0 && (store.close(), process.exit(0));
    server.close(done);
    internal.close(done);
    server.closeAllConnections();
    internal.closeAllConnections();
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

server.listen(PORT, HOST, () => console.log(`Dashboard on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
internal.listen(INTERNAL_PORT, env.INTERNAL_HOST ?? HOST, () => console.log(`Dashboard's apps' port on ${INTERNAL_PORT}`));
