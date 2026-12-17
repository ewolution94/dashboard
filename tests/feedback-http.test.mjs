// Feedback over HTTP: the apps' port takes reports (X-Site, X-Client) and serves the widget; the page's
// API lists and triages them behind the guard (same-origin JSON writes only). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAppApi, createPageApi } from '../server/api.mjs';
import { createDashboard } from '../server/dashboard.mjs';
import { createErrors } from '../server/errors.mjs';
import { createFeedback, ERRORS_TOKEN, withHosts } from '../server/feedback.mjs';
import { createGuard } from '../server/guard.mjs';
import { openStore } from '../server/store.mjs';

const catalog = JSON.parse(readFileSync(new URL('../server/catalog.json', import.meta.url), 'utf8'));
const hostOf = (slug) => catalog.apps.find((a) => a.slug === slug).host;

async function serve(t, { widget = () => ({ body: Buffer.from('/* widget */'), etag: '"w1"' }), supported, deploys } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-feedback-http-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const dashboard = createDashboard(store, { catalog });
  const feedback = createFeedback(store.db, { known: (slug) => catalog.apps.some((a) => a.slug === slug), ...(supported && { supported }), log: () => {} });
  const guard = createGuard({ access: null, open: true });
  const errors = createErrors(store.db, {
    apps: () => catalog.apps.map((a) => a.slug),
    known: (slug) => catalog.apps.some((a) => a.slug === slug),
    supported: (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true),
    byDefault: (slug) => catalog.apps.some((a) => a.slug === slug && a.errors === true),
    log: () => {},
  });
  const pageApi = createPageApi(dashboard, { feedback, errors, deploys });
  const appApi = createAppApi(dashboard, { feedback, errors, widget: () => widget(feedback, errors) });
  const page = http.createServer(async (req, res) => {
    const allowed = await guard(req);
    if (!allowed.ok) return res.writeHead(allowed.status).end(allowed.text);
    if (!(await pageApi(req, res))) res.writeHead(404).end();
  });
  const internal = http.createServer(async (req, res) => {
    if (!(await appApi(req, res))) res.writeHead(404).end();
  });
  const listen = (s) => new Promise((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`)));
  const urls = { page: await listen(page), internal: await listen(internal) };
  t.after(() => {
    for (const s of [page, internal]) (s.closeAllConnections(), s.close());
    store.close();
    rmSync(dir, { recursive: true });
  });
  return urls;
}

const send = (base, body, headers = {}) =>
  fetch(`${base}/v1/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-site': 'stichle', 'x-client': 'abc', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const write = (url, method, body, headers = {}) =>
  fetch(url, { method, headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers }, body: JSON.stringify(body) });

test('an app relays a report; the page lists it and the state counts it', async (t) => {
  const { page, internal } = await serve(t);
  const res = await send(internal, { kind: 'bug', text: 'The cards jump back.', path: '/t', viewport: '390×844' });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  const { items, counts } = await (await fetch(`${page}/api/feedback`)).json();
  assert.equal(items.length, 1);
  assert.equal(items[0].app, 'stichle');
  assert.equal(counts.new, 1);
  assert.equal((await (await fetch(`${page}/api/state`)).json()).feedback.new, 1);
});

test('the intake refuses a missing site, an unknown app, a big body, bad JSON and the wrong method', async (t) => {
  const { internal } = await serve(t);
  assert.equal((await send(internal, { kind: 'bug', text: 'hello' }, { 'x-site': '' })).status, 400);
  assert.equal((await send(internal, { kind: 'bug', text: 'hello' }, { 'x-site': 'not-an-app' })).status, 404);
  assert.equal((await send(internal, { kind: 'bug', text: 'x'.repeat(20_000) })).status, 413);
  assert.equal((await send(internal, '{nope')).status, 400);
  assert.equal((await fetch(`${internal}/v1/feedback`)).status, 405);
  for (let i = 0; i < 5; i++) await send(internal, { kind: 'idea', text: `idea ${i}` }, { 'x-client': 'same' });
  const slow = await send(internal, { kind: 'idea', text: 'one more' }, { 'x-client': 'same' });
  assert.equal(slow.status, 429);
  assert.equal((await slow.json()).error, 'slow-down');
});

test('the widget comes with an ETag and no-cache, 304 when unchanged, 404 before it is built', async (t) => {
  const { internal } = await serve(t);
  const res = await fetch(`${internal}/v1/feedback.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/javascript/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.equal(res.headers.get('etag'), '"w1"');
  assert.equal(await res.text(), '/* widget */');
  assert.equal((await fetch(`${internal}/v1/feedback.js`, { headers: { 'if-none-match': '"w1"' } })).status, 304);
  const none = await serve(t, { widget: () => null });
  assert.equal((await fetch(`${none.internal}/v1/feedback.js`)).status, 404);
});

test('triage from the page: same-origin JSON only', async (t) => {
  const { page, internal } = await serve(t);
  await send(internal, { kind: 'bug', text: 'First' }, { 'x-client': 'a' });
  await send(internal, { kind: 'bug', text: 'Second' }, { 'x-client': 'b' });
  const [second, first] = (await (await fetch(`${page}/api/feedback`)).json()).items;
  assert.equal((await write(`${page}/api/feedback/${first.id}`, 'PATCH', { status: 'planned' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await write(`${page}/api/feedback/${first.id}`, 'PATCH', { status: 'planned', note: 'next week' })).status, 200);
  assert.equal((await write(`${page}/api/feedback/${second.id}/merge`, 'POST', { into: first.id })).status, 200);
  assert.equal((await write(`${page}/api/feedback/${second.id}/merge`, 'POST', {})).status, 400);
  let { items } = await (await fetch(`${page}/api/feedback`)).json();
  assert.equal(items.length, 1);
  assert.equal(items[0].reports.length, 2);
  assert.equal(items[0].note, 'next week');
  assert.equal((await write(`${page}/api/feedback/${second.id}/split`, 'POST', {})).status, 200);
  assert.equal((await write(`${page}/api/feedback/${first.id}`, 'DELETE', {})).status, 200);
  assert.equal((await write(`${page}/api/feedback/999`, 'DELETE', {})).status, 404);
  ({ items } = await (await fetch(`${page}/api/feedback`)).json());
  assert.deepEqual(items.map((i) => i.id), [second.id]);
  // The apps' port has no page API, and the page's has no intake.
  assert.equal((await fetch(`${internal}/api/feedback`)).status, 404);
  assert.equal((await fetch(`${page}/v1/feedback`, { method: 'POST' })).status, 404);
});

test('the button switched off in an app: the script names its host, its reports are refused; on again, both come back', async (t) => {
  const built = Buffer.from('var off=`__EWO_FEEDBACK_OFF__`;');
  const { page, internal } = await serve(t, {
    supported: (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true),
    widget: (feedback) => withHosts(built, { off: feedback.off().map(hostOf) }),
  });
  const state = async () => (await (await fetch(`${page}/api/state`)).json()).feedbackOff;
  const button = (slug, body, headers) => write(`${page}/api/feedback/button/${slug}`, 'PUT', body, headers);
  assert.deepEqual(await state(), []);
  const before = await fetch(`${internal}/v1/feedback.js`);
  assert.equal(await before.text(), 'var off=[];');
  const etag = before.headers.get('etag');

  assert.equal((await button('stichle', { show: false }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await button('stichle', { show: 'no' })).status, 400);
  // An app without the button yet (whichever the catalogue still has) can't be switched.
  const without = catalog.apps.find((a) => !a.feedback).slug;
  assert.equal((await (await button(without, { show: false })).json()).error, 'unsupported', `${without} has no button yet`);
  assert.equal((await button('Not_A_Slug', { show: false })).status, 404);
  assert.equal((await fetch(`${page}/api/feedback/button/stichle`)).status, 405);
  assert.equal((await button('stichle', { show: false })).status, 200);
  assert.equal((await button('atrium', { show: false })).status, 200);
  assert.deepEqual(await state(), ['atrium', 'stichle']);

  // The apps revalidate with their old ETag and get the new list: Atrium by its own host.
  const after = await fetch(`${internal}/v1/feedback.js`, { headers: { 'if-none-match': etag } });
  assert.equal(after.status, 200);
  assert.equal(await after.text(), 'var off=["apps.ewolution.cloud","stichle.ewolution.cloud"];');
  assert.notEqual(after.headers.get('etag'), etag);
  const refused = await send(internal, { kind: 'bug', text: 'Still open from before' });
  assert.deepEqual([refused.status, (await refused.json()).error], [403, 'off']);
  assert.equal((await send(internal, { kind: 'idea', text: 'From Pitcher' }, { 'x-site': 'pitcher' })).status, 201);

  assert.equal((await button('stichle', { show: true })).status, 200);
  assert.deepEqual(await state(), ['atrium']);
  assert.equal((await send(internal, { kind: 'bug', text: 'Back again' }, { 'x-client': 'c' })).status, 201);
});

test('a batch of script errors takes the same path, where the app’s reports are on', async (t) => {
  const built = Buffer.from(`e=\`${ERRORS_TOKEN}\`;`);
  const { page, internal } = await serve(t, { widget: (feedback, errors) => withHosts(built, { errorsOn: errors.on().map(hostOf) }) });
  const errorsBatch = { kind: 'errors', path: '/t', browser: 'Safari 18 · iOS', errors: [{ message: 'Room 4815162342 not found', frames: [{ file: '/assets/index-BxY12abc.js', fn: 'join', line: 1, col: 9 }] }] };
  assert.equal((await send(internal, errorsBatch, { 'x-site': 'fundus' })).status, 403, 'off in the catalogue, whatever the page sends');
  const hosts = JSON.parse((await (await fetch(`${internal}/v1/feedback.js`)).text()).slice(2, -1));
  assert.equal(hosts.length, catalog.apps.filter((a) => a.errors === true).length, 'every app the catalogue says yes to');
  assert.ok(hosts.includes(hostOf('stichle')) && !hosts.includes(hostOf('fundus')));
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'PUT', { on: 'yes' })).status, 400);
  assert.equal((await write(`${page}/api/errors/reports/census`, 'PUT', { on: true })).status, 404, 'no feedback script');
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'POST', { on: true })).status, 405);
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'PUT', { on: true }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'PUT', { on: false })).status, 200);
  assert.ok(!JSON.parse((await (await fetch(`${internal}/v1/feedback.js`)).text()).slice(2, -1)).includes(hostOf('stichle')), 'the switch beats the catalogue');
  assert.equal((await send(internal, errorsBatch)).status, 403);
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'PUT', { on: true })).status, 200);
  assert.equal((await send(internal, errorsBatch)).status, 201);
  assert.equal((await send(internal, { ...errorsBatch, errors: [] })).status, 400);
  const { groups, counts } = await (await fetch(`${page}/api/errors`)).json();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].message, 'Room … not found');
  assert.equal(groups[0].file, '/assets/index.js');
  assert.equal(counts.new, 1);
  const state = await (await fetch(`${page}/api/state`)).json();
  assert.ok(state.errorsOn.includes('stichle') && !state.errorsOn.includes('fundus'));
  assert.equal(state.errors.new, 1);
  assert.equal((await write(`${page}/api/errors/${groups[0].id}`, 'PATCH', { status: 'seen' })).status, 200);
  assert.equal((await write(`${page}/api/errors/${groups[0].id}`, 'DELETE', {})).status, 405);
  assert.equal((await write(`${page}/api/errors/x`, 'PATCH', { status: 'seen' })).status, 404);
  assert.equal((await (await fetch(`${page}/api/errors`)).json()).counts.seen, 1);
  const open = await (await fetch(`${page}/api/errors/${groups[0].id}`)).json();
  assert.equal(open.times.length, 1);
  assert.equal(open.facts.total, 1);
  assert.equal(open.occurrences[0].browser, 'Safari 18 · iOS');
  assert.equal((await fetch(`${page}/api/errors/999`)).status, 404);
  assert.equal((await fetch(`${page}/api/errors/${groups[0].id}/ignore-like`)).status, 405);
  assert.equal((await write(`${page}/api/errors/${groups[0].id}/ignore-like`, 'POST', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.deepEqual(await (await write(`${page}/api/errors/${groups[0].id}/ignore-like`, 'POST', {})).json(), { ok: true, groups: 1 });
  assert.equal((await (await fetch(`${page}/api/errors`)).json()).counts.ignored, 1);
  assert.deepEqual((await (await fetch(`${page}/api/errors`)).json()).deploys, [], 'no Census, no deploys');
  // The feedback items stay apart.
  assert.equal((await (await fetch(`${page}/api/feedback`)).json()).items.length, 0);
});

test('the errors list carries each deploy from Census with the app’s errors before and since', async (t) => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  const deploys = { list: async () => [{ app: 'stichle', at, ok: true, notes: ['Cards drop back.'] }] };
  const { page, internal } = await serve(t, { deploys });
  assert.equal((await write(`${page}/api/errors/reports/stichle`, 'PUT', { on: true })).status, 200);
  assert.equal((await send(internal, { kind: 'errors', path: '/t', errors: [{ message: 'boom happened here', count: 2 }] })).status, 201);
  const body = await (await fetch(`${page}/api/errors`)).json();
  assert.deepEqual(body.deploys, [{ app: 'stichle', at, ok: true, notes: ['Cards drop back.'], before: 0, since: 2 }]);
});
