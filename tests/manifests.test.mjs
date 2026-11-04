// The manifests Dashboard reads itself (the landing's /ewo.config.json): npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDashboard } from '../server/dashboard.mjs';
import { createManifestReader, manifestSources } from '../server/manifests.mjs';
import { openStore } from '../server/store.mjs';

const catalog = JSON.parse(readFileSync(new URL('../server/catalog.json', import.meta.url), 'utf8'));
const landing = JSON.parse(readFileSync(new URL('../fixtures/manifests/landing.json', import.meta.url), 'utf8'));

/** A reader over a fetch that answers whatever `answer` holds at the time, and a log that keeps lines. */
function fresh() {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-manifests-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const dashboard = createDashboard(store, { catalog });
  const lines = [];
  const log = { log: (line) => lines.push(line), warn: (line) => lines.push(`! ${line}`) };
  const box = { answer: () => new Response(JSON.stringify(landing)) };
  const fetch = async (url) => {
    assert.equal(url, 'http://ewolution-landing/ewo.config.json');
    return box.answer();
  };
  const reader = createManifestReader(dashboard, store, manifestSources(catalog), { fetch, log });
  return { store, dashboard, reader, box, lines, done: () => (store.close(), rmSync(dir, { recursive: true })) };
}

test('the catalogue says where the landing’s manifest is; DASHBOARD_MANIFESTS can point elsewhere', () => {
  assert.deepEqual(manifestSources(catalog), { landing: 'http://ewolution-landing/ewo.config.json' });
  assert.deepEqual(manifestSources(catalog, 'landing=http://127.0.0.1:5995/ewo.config.json, other=http://x/y.json,junk'), {
    landing: 'http://127.0.0.1:5995/ewo.config.json',
    other: 'http://x/y.json',
  });
});

test('the landing’s manifest is read and kept, and read again only puts it back when it changed', async () => {
  const { store, dashboard, reader, box, lines, done } = fresh();
  assert.deepEqual(await reader.readAll(), { landing: 'changed' });
  assert.deepEqual(store.app('landing').manifest.settings.selected.default, ['planum', 'stichle', 'harbor']);
  assert.deepEqual(dashboard.resolved('landing').body['order.machine'], ['harbor', 'mulpur']);
  const at = store.app('landing').announcedAt;

  assert.deepEqual(await reader.readAll(), { landing: 'same' });
  assert.equal(store.app('landing').announcedAt, at);

  // A new row on the landing reaches Dashboard with the next read, at the end of its group.
  const next = structuredClone(landing);
  next.settings['order.machine'].ids.push({ id: 'newtool', label: 'New tool', hint: 'localhost' });
  next.settings.selected.ids.push({ id: 'newtool', label: 'New tool', hint: 'localhost' });
  box.answer = () => new Response(JSON.stringify(next));
  assert.deepEqual(await reader.readAll(), { landing: 'changed' });
  assert.deepEqual(dashboard.resolved('landing').body['order.machine'], ['harbor', 'mulpur', 'newtool']);
  assert.equal(lines.filter((l) => l.startsWith('!')).length, 0);
  done();
});

test('a failed read keeps the last manifest, and says so once until it works again', async () => {
  const { store, dashboard, reader, box, lines, done } = fresh();
  await reader.readAll();
  dashboard.set('landing', 'selected', ['linea', 'stichle', 'harbor']);

  for (const answer of [() => Promise.reject(new TypeError('fetch failed')), () => new Response('nope', { status: 502 }), () => new Response('{')]) {
    box.answer = answer;
    assert.deepEqual(await reader.readAll(), { landing: 'failed' });
  }
  assert.equal(lines.filter((l) => l.startsWith('!')).length, 1, lines.join('\n'));
  assert.deepEqual(dashboard.resolved('landing').body.selected, ['linea', 'stichle', 'harbor']);
  assert.ok(store.app('landing'));

  // A manifest that names another app is refused like a PUT would be.
  box.answer = () => new Response(JSON.stringify({ ...landing, app: 'clinch' }));
  assert.deepEqual(await reader.readAll(), { landing: 'failed' });

  box.answer = () => new Response(JSON.stringify(landing));
  assert.deepEqual(await reader.readAll(), { landing: 'same' });
  assert.match(lines.at(-1), /^manifest landing: unchanged from http:\/\/ewolution-landing/);
  done();
});
