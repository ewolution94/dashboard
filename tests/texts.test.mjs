// The owner's words for the Feedback and Coffee rows: only what differs from the default is kept, one
// line of plain text, written into the script every app relays.
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createPageApi } from '../server/api.mjs';
import { withHosts } from '../server/feedback.mjs';
import { MAX_TEXT, cleanText, createTexts } from '../server/texts.mjs';
import { ROW_TEXTS } from '../widget/row-texts.ts';

const make = () => createTexts(new DatabaseSync(':memory:'), { log: () => {} });

test('nothing is kept until the owner words a row, and an empty text goes back to the default', () => {
  const texts = make();
  assert.deepEqual(texts.state(), {});
  assert.equal(texts.set('coffee', 'de', ' Danke\n für den  Kaffee. ').text, 'Danke für den Kaffee.');
  texts.set('feedback', 'en', 'Say hello.');
  texts.set('feedback', 'en', 'Say hi.');
  assert.deepEqual(texts.state(), { coffee: { de: 'Danke für den Kaffee.' }, feedback: { en: 'Say hi.' } });
  assert.equal(texts.set('coffee', 'de', '  ').text, '');
  assert.deepEqual(texts.state(), { feedback: { en: 'Say hi.' } });
});

test('only the two rows, the two languages and a text that fits', () => {
  const texts = make();
  assert.equal(texts.set('imprint', 'en', 'x').status, 404);
  assert.equal(texts.set('constructor', 'en', 'x').status, 404);
  assert.equal(texts.set('coffee', 'fr', 'x').error, 'bad-lang');
  assert.equal(cleanText(null), null);
  assert.equal(cleanText('x'.repeat(MAX_TEXT)).length, MAX_TEXT);
  assert.equal(texts.set('coffee', 'en', 'x'.repeat(MAX_TEXT + 1)).error, 'bad-text');
  assert.deepEqual(texts.state(), {});
  for (const row of Object.values(ROW_TEXTS)) for (const text of Object.values(row)) assert.equal(cleanText(text), text, 'a default is a text the owner could enter');
});

test('the script carries them as data, whatever is in them, and its ETag follows', () => {
  const built = Buffer.from('t="__EWO_TEXTS__";');
  const texts = { feedback: { en: `"'\`$& </script> \u2028 \\ ` } };
  const { body, etag } = withHosts(built, { texts });
  assert.deepEqual(new Function(`let t;${body}return t`)(), texts);
  assert.notEqual(etag, withHosts(built).etag);
  assert.equal(withHosts(built).body.toString(), 't=({});');
});

test('the page API', async (t) => {
  const api = createPageApi({ state: () => ({}) }, { texts: make() });
  const server = http.createServer(async (req, res) => {
    if (!(await api(req, res))) res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => (server.closeAllConnections(), server.close()));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const put = async (path, body) => {
    const res = await fetch(`${base}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) });
    const { error, text } = await res.json();
    return [res.status, error ?? text];
  };
  assert.deepEqual(await put('/texts/coffee', { lang: 'en', text: 'Thanks!' }), [200, 'Thanks!']);
  assert.deepEqual(await put('/texts/coffee', { lang: 'en' }), [400, 'bad-text']);
  assert.deepEqual(await put('/texts/nothing', { lang: 'en', text: 'x' }), [404, 'not-found']);
  assert.deepEqual(await put('/texts', { lang: 'en', text: 'x' }), [404, 'not-found']);
  assert.equal((await fetch(`${base}/texts/coffee`)).status, 405);
  assert.deepEqual((await (await fetch(`${base}/state`)).json()).texts, { coffee: { en: 'Thanks!' } });
});
