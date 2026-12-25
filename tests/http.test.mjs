// The two HTTP faces and the guard in front of the page's: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAppApi, createPageApi } from '../server/api.mjs';
import { createDashboard } from '../server/dashboard.mjs';
import { createGuard } from '../server/guard.mjs';
import { openStore } from '../server/store.mjs';

const catalog = JSON.parse(readFileSync(new URL('../server/catalog.json', import.meta.url), 'utf8'));
const yksi = JSON.parse(readFileSync(new URL('../fixtures/manifests/yksi.json', import.meta.url), 'utf8'));
const atrium = JSON.parse(readFileSync(new URL('../fixtures/manifests/atrium.json', import.meta.url), 'utf8'));

/** The public port as server.mjs wires it (guard, then the page's API), and the internal port. */
async function serve({ access = null, open = true, now } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-http-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const dashboard = createDashboard(store, { catalog, ...(now && { now }) });
  const guard = createGuard({ access, open });
  const who = new WeakMap();
  const pageApi = createPageApi(dashboard, { who: (req) => who.get(req) ?? null });
  const appApi = createAppApi(dashboard);
  const page = http.createServer(async (req, res) => {
    const allowed = await guard(req);
    if (!allowed.ok) return res.writeHead(allowed.status).end(allowed.text);
    if (allowed.email) who.set(req, allowed.email);
    if (!(await pageApi(req, res))) res.writeHead(404).end();
  });
  const internal = http.createServer(async (req, res) => {
    if (!(await appApi(req, res))) res.writeHead(404).end();
  });
  const listen = (s) => new Promise((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`)));
  const urls = { page: await listen(page), internal: await listen(internal) };
  return {
    ...urls,
    store,
    close() {
      for (const s of [page, internal]) (s.closeAllConnections(), s.close());
      store.close();
      rmSync(dir, { recursive: true });
    },
  };
}

const write = (url, body, headers = {}) =>
  fetch(url, { method: url.includes('/revert/') ? 'POST' : 'PUT', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers }, body: JSON.stringify(body) });

test('an app announces, reads its values with an ETag, and gets 304 until something changes', async () => {
  const s = await serve();
  assert.equal((await write(`${s.internal}/v1/manifest/yksi`, yksi)).status, 204);
  assert.equal((await write(`${s.internal}/v1/manifest/yksi`, { app: 'yksi' })).status, 400);
  const first = await fetch(`${s.internal}/v1/config/yksi`);
  const etag = first.headers.get('etag');
  assert.deepEqual([first.status, await first.json()], [200, { family: {}, app: {} }]);
  assert.equal((await fetch(`${s.internal}/v1/config/yksi`, { headers: { 'if-none-match': etag } })).status, 304);
  assert.equal((await write(`${s.page}/api/values/yksi/target`, { value: 200, since: 0 })).status, 200);
  const second = await fetch(`${s.internal}/v1/config/yksi`, { headers: { 'if-none-match': etag } });
  assert.deepEqual([second.status, (await second.json()).app], [200, { target: 200 }]);
  // The internal port has nothing else; the page's port has no /v1.
  assert.equal((await fetch(`${s.internal}/api/state`)).status, 404);
  assert.equal((await fetch(`${s.page}/v1/config/yksi`)).status, 404);
  s.close();
});

test('the page reads state, changes a value, sees a conflict, reverts, and pages through history', async () => {
  const s = await serve();
  await write(`${s.internal}/v1/manifest/yksi`, yksi);
  const state = await (await fetch(`${s.page}/api/state`)).json();
  assert.equal(state.apps.find((a) => a.slug === 'yksi').manifest.settings.target.default, 500);
  const set = await (await write(`${s.page}/api/values/yksi/target`, { value: 200, since: 0 })).json();
  const conflict = await write(`${s.page}/api/values/yksi/target`, { value: 0, since: 0 });
  assert.deepEqual([conflict.status, await conflict.json()], [409, { error: 'changed', current: 200, rev: set.revision.id }]);
  assert.equal((await write(`${s.page}/api/values/yksi/target`, { value: 9 })).status, 422);
  assert.equal((await write(`${s.page}/api/values/yksi/target`, {})).status, 400);
  const undo = await (await write(`${s.page}/api/revert/${set.revision.id}`, {})).json();
  assert.equal(undo.revision.reverts, set.revision.id);
  const history = await (await fetch(`${s.page}/api/history?scope=yksi&limit=1`)).json();
  assert.deepEqual([history.items.length, history.total, history.items[0].id], [1, 2, undo.revision.id]);
  assert.equal((await fetch(`${s.page}/api/history?scope=Bad!`)).status, 400);
  s.close();
});

test("a draft reaches the app's preview, never its values, and is gone once dropped", async (t) => {
  const s = await serve();
  t.after(() => s.close());
  await write(`${s.internal}/v1/manifest/atrium`, atrium);
  const id = 'a'.repeat(21) + 'Q';
  const draftUrl = `${s.page}/api/drafts/${id}`;
  const wall = structuredClone(atrium.settings.wall.default);
  wall.narrow.heights.cantina = 470;
  assert.equal((await write(draftUrl, { scope: 'atrium', key: 'wall', value: wall })).status, 200);
  const got = await fetch(`${s.internal}/v1/draft/atrium/${id}`);
  const body = await got.json();
  assert.equal(got.status, 200);
  assert.deepEqual([body.key, body.value.narrow.heights.cantina], ['wall', 470]);
  // No revision, nothing for the app's values.
  assert.deepEqual((await (await fetch(`${s.internal}/v1/config/atrium`)).json()).app, {});
  assert.equal((await (await fetch(`${s.page}/api/history`)).json()).total, 0);
  // Back to built-in is stored as the wall the app would fall back to.
  await write(draftUrl, { scope: 'atrium', key: 'wall', value: null });
  const back = (await (await fetch(`${s.internal}/v1/draft/atrium/${id}`)).json()).value;
  assert.deepEqual([back.wide, back.narrow.heights], [atrium.settings.wall.default.wide, atrium.settings.wall.default.narrow.heights]);
  // Checked like a value: a tile off the grid, an unknown key or app, the family, a malformed id.
  const off = structuredClone(wall);
  off.wide.web[Object.keys(off.wide.web)[0]] = [20, 0, 3, 1];
  assert.equal((await write(draftUrl, { scope: 'atrium', key: 'wall', value: off })).status, 422);
  assert.equal((await write(draftUrl, { scope: 'atrium', key: 'nope', value: 1 })).status, 404);
  assert.equal((await write(draftUrl, { scope: 'family', key: 'lang', value: 'de' })).status, 404);
  assert.equal((await write(`${s.page}/api/drafts/short`, { scope: 'atrium', key: 'wall', value: wall })).status, 404);
  // Only that app gets it, and only on the internal port.
  assert.equal((await fetch(`${s.internal}/v1/draft/yksi/${id}`)).status, 404);
  assert.equal((await fetch(`${s.page}/v1/draft/atrium/${id}`)).status, 404);
  // Writes need the page's origin like any other; then Apply or Discard drops it.
  assert.equal((await fetch(draftUrl, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(draftUrl, { method: 'DELETE', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: '{}' })).status, 200);
  assert.equal((await fetch(`${s.internal}/v1/draft/atrium/${id}`)).status, 404);
});

test('the page forgets a renamed app once it has gone quiet, and nothing else', async (t) => {
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const s = await serve({ now: () => new Date(clock) });
  t.after(() => s.close());
  const forget = (slug, headers = { 'sec-fetch-site': 'same-origin' }) =>
    fetch(`${s.page}/api/apps/${slug}`, { method: 'DELETE', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
  const stateOf = async (slug) => (await (await fetch(`${s.page}/api/state`)).json()).apps.find((a) => a.slug === slug);
  assert.equal((await write(`${s.internal}/v1/manifest/seriatim`, { ...yksi, app: 'seriatim' })).status, 204);
  // Dashboard just started: it can't tell yet whether the app still runs.
  assert.equal((await stateOf('seriatim')).keep, 'starting');
  assert.deepEqual([(await forget('seriatim')).status, (await (await forget('seriatim')).json()).error], [409, 'starting']);
  clock += 3 * 60_000;
  assert.equal((await stateOf('seriatim')).keep, null);
  assert.equal((await stateOf('yksi')).keep, undefined, 'a listed app has nothing to forget');
  assert.equal((await forget('seriatim', {})).status, 403, 'only from the page');
  assert.equal((await (await forget('yksi')).json()).error, 'listed');
  assert.equal((await forget('nope')).status, 404);
  assert.equal((await forget('Not_A_Slug')).status, 404);
  assert.equal((await fetch(`${s.page}/api/apps/seriatim`)).status, 405);
  assert.equal((await fetch(`${s.internal}/api/apps/seriatim`, { method: 'DELETE' })).status, 404, 'never on the apps’ port');
  assert.equal((await forget('seriatim')).status, 200);
  assert.equal(await stateOf('seriatim'), undefined);
});

test('writes come only from the page’s own origin, and only as JSON', async () => {
  const s = await serve();
  await write(`${s.internal}/v1/manifest/yksi`, yksi);
  assert.equal((await write(`${s.page}/api/values/yksi/target`, { value: 200 }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await write(`${s.page}/api/values/yksi/target`, { value: 200 }, { 'content-type': 'text/plain' })).status, 403);
  const noHeader = await fetch(`${s.page}/api/values/yksi/target`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"value":200}' });
  assert.equal(noHeader.status, 403, 'curl and other non-browsers send no Sec-Fetch-Site');
  assert.equal((await fetch(`${s.page}/api/state`)).status, 200, 'reads need neither');
  s.close();
});

test('without Access it refuses everything but the public paths; with it, only signed requests get in', async () => {
  const closed = await serve({ open: false });
  assert.equal((await fetch(`${closed.page}/api/state`)).status, 503);
  assert.equal((await fetch(`${closed.page}/healthz`)).status, 404, 'past the guard (the test server has no /healthz)');
  closed.close();

  const access = { check: async (req) => (req.headers['cf-access-jwt-assertion'] === 'good' ? 'me@example.com' : undefined) };
  const s = await serve({ access, open: false });
  assert.equal((await fetch(`${s.page}/api/state`)).status, 403);
  assert.equal((await fetch(`${s.page}/api/state`, { headers: { 'cf-access-jwt-assertion': 'forged' } })).status, 403);
  assert.equal((await fetch(`${s.page}/api/state`, { headers: { 'cf-access-jwt-assertion': 'good' } })).status, 200);
  assert.equal((await fetch(`${s.page}/icons/apple-touch-icon.png`)).status, 404, 'an icon passes the guard unsigned');
  await write(`${s.internal}/v1/manifest/yksi`, yksi);
  await write(`${s.page}/api/values/yksi/stack`, { value: true }, { 'cf-access-jwt-assertion': 'good' });
  assert.equal(s.store.history().items[0].by, 'me@example.com');
  s.close();
});

test("Folio's config helper, as an app runs it, sees a change made in the page and keeps it when Dashboard goes", async () => {
  const { createConfig } = await import('../vendor/ewo/elements/config-server.js');
  const s = await serve();
  const config = createConfig({ manifest: yksi, url: s.internal, every: 50, log: () => {} });
  let up = true;
  try {
    await config.start();
    assert.equal(config.state(), 'ok');
    assert.deepEqual([config.get().values.target, config.get().sources.lang], [500, 'own']);
    assert.ok(s.store.app('yksi'), 'the manifest is announced');

    const before = config.etag();
    assert.equal((await write(`${s.page}/api/values/yksi/target`, { value: 200, since: 0 })).status, 200);
    assert.equal((await write(`${s.page}/api/values/family/theme`, { value: 'dark', since: 0 })).status, 200);
    for (let i = 0; i < 80 && (config.get().values.target !== 200 || config.get().sources.theme !== 'family'); i++) await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual([config.get().values.target, config.get().sources.theme], [200, 'family']);
    assert.notEqual(config.etag(), before);
    assert.match(config.inject('<html><head><title>Yksi</title></head></html>'), /<script type="application\/json" id="ewo-config">\{[^<]*"target":200/);

    s.close();
    up = false;
    for (let i = 0; i < 40 && config.state() !== 'down'; i++) await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual([config.state(), config.get().values.target], ['down', 200]);
  } finally {
    config.stop();
    if (up) s.close();
  }
});
