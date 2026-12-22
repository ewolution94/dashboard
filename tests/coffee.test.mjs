// The coffee row: off everywhere, nothing without a page to lead to, and only a real https address
// reaches the script every app relays. npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createPageApi } from '../server/api.mjs';
import { cleanUrl, createCoffee } from '../server/coffee.mjs';
import { COFFEE_TOKEN, withHosts } from '../server/feedback.mjs';

const APPS = [
  { slug: 'fundus', host: 'fundus.x', name: 'Fundus' },
  { slug: 'taeterle', host: 'taeterle.x', name: 'Täterle' },
  { slug: 'census', host: 'census.x', name: 'Census' },
];
const make = () => createCoffee(new DatabaseSync(':memory:'), { supported: (slug) => slug !== 'census', log: () => {} });

test('off everywhere, and on only with a page', () => {
  const coffee = make();
  assert.deepEqual(coffee.state(), { url: '', on: [] });
  assert.equal(coffee.live(APPS), null);
  assert.equal(coffee.setOn('fundus', true).error, 'no-coffee-page');
  assert.equal(coffee.setPage('https://ko-fi.com/someone').ok, true);
  assert.equal(coffee.live(APPS), null, 'a page alone shows nowhere');
  assert.equal(coffee.setOn('census', true).error, 'unsupported');
  assert.equal(coffee.setOn('fundus', true).ok, true);
  assert.equal(coffee.setOn('taeterle', true).ok, true);
  assert.deepEqual(coffee.live(APPS), { url: 'https://ko-fi.com/someone', apps: { 'fundus.x': 'Fundus', 'taeterle.x': 'Täterle' } });
  coffee.setOn('taeterle', false);
  assert.deepEqual(coffee.state().on, ['fundus']);
  // No page: gone from every app at once, the switch kept for when there is one again.
  assert.equal(coffee.setPage(' ').url, '');
  assert.equal(coffee.live(APPS), null);
  assert.deepEqual(coffee.state().on, ['fundus']);
});

test('only an https address without a login is a page', () => {
  assert.equal(cleanUrl(' https://buymeacoffee.com/someone '), 'https://buymeacoffee.com/someone');
  for (const bad of ['javascript:alert(1)', 'http://ko-fi.com/a', 'ko-fi.com/a', 'https://a:b@ko-fi.com/', 'https://localhost/', 'data:text/html,x', 'https://ko-fi.com/' + 'a'.repeat(200), null, 4]) {
    assert.equal(cleanUrl(bad), null, String(bad).slice(0, 40));
  }
});

test('the script carries it, and its ETag follows', () => {
  const built = Buffer.from(`c=\`${COFFEE_TOKEN}\`;`);
  const coffee = { url: 'https://ko-fi.com/a', apps: { 'fundus.x': 'Fundus' } };
  assert.equal(withHosts(built).body.toString(), 'c=(null);');
  assert.equal(withHosts(built, { coffee }).body.toString(), `c=(${JSON.stringify(coffee)});`);
  assert.notEqual(withHosts(built).etag, withHosts(built, { coffee }).etag);
});

test('the page’s API: the address, the switches, the state', async (t) => {
  const api = createPageApi({ state: () => ({}) }, { coffee: make() });
  const server = http.createServer(async (req, res) => (await api(req, res)) || res.writeHead(404).end());
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => (server.closeAllConnections(), server.close()));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const put = async (path, body) => {
    const res = await fetch(base + path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return [res.status, (await res.json()).error];
  };
  assert.deepEqual(await put('/coffee/fundus', { show: true }), [409, 'no-coffee-page']);
  assert.deepEqual(await put('/coffee', { url: 'http://ko-fi.com/a' }), [400, 'bad-url']);
  assert.deepEqual(await put('/coffee', {}), [400, 'bad-url']);
  assert.deepEqual(await put('/coffee', { url: 'https://ko-fi.com/a' }), [200, undefined]);
  assert.deepEqual(await put('/coffee/fundus', { show: 'yes' }), [400, 'no-show']);
  assert.deepEqual(await put('/coffee/Not_A_Slug', { show: true }), [404, 'not-found']);
  assert.deepEqual(await put('/coffee/fundus', { show: true }), [200, undefined]);
  assert.equal((await fetch(`${base}/coffee`)).status, 405);
  assert.deepEqual((await (await fetch(`${base}/state`)).json()).coffee, { url: 'https://ko-fi.com/a', on: ['fundus'] });
});
