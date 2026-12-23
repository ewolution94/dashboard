// Update notices: what's accepted, which one is live, and who gets told (widget/notice.ts). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { createAppApi, createPageApi } from '../server/api.mjs';
import { byHost, NOTICES_TOKEN, withHosts } from '../server/feedback.mjs';
import { cleanDrafts, cleanNotice, createNotices } from '../server/notices.mjs';

const DAY = 24 * 3600_000;
const notice = (extra = {}) => ({ style: 'banner', title: { en: 'Stats', de: 'Statistiken' }, body: { en: 'Leaders and ranks.' }, href: '/stats', ...extra });
function open(t) {
  const clock = { now: new Date('2026-12-22T12:00:00Z') };
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { clock, notices: createNotices(db, { apps: () => ['clinch', 'stichle'], now: () => clock.now, log: () => {} }) };
}

test('a notice needs English words, a known style, and a link inside the app', () => {
  assert.deepEqual(cleanNotice(notice({ title: { en: '  Stats \n tab ', de: ' ' } })), { style: 'banner', title: { en: 'Stats tab' }, body: { en: 'Leaders and ranks.' }, href: '/stats' });
  assert.equal(cleanNotice(notice({ href: '' })).href, undefined);
  assert.equal(cleanNotice(notice({ style: 'popup' })).error, 'bad-style');
  assert.equal(cleanNotice(notice({ title: { de: 'Nur Deutsch' } })).error, 'bad-title');
  assert.equal(cleanNotice(notice({ body: { en: 'x'.repeat(241) } })).error, 'bad-text');
  for (const href of ['https://x.example/', '//x.example', '/\\x.example', 'javascript:alert(1)', 'stats', '/a b']) assert.equal(cleanNotice(notice({ href })).error, 'bad-link', href);
  assert.equal(cleanNotice(null).error, 'bad-body');
});

test('several notes go out as one notice: two to six lines, each like a text, in place of the text', () => {
  const lines = [{ en: ' Stats tab ', de: 'Statistik' }, { en: 'Tabs you can drag.' }];
  assert.deepEqual(cleanNotice(notice({ body: undefined, lines })), { style: 'banner', title: { en: 'Stats', de: 'Statistiken' }, lines: [{ en: 'Stats tab', de: 'Statistik' }, { en: 'Tabs you can drag.' }], href: '/stats' });
  // A list of one is a plain text, so it looks as a single note always did.
  assert.deepEqual(cleanNotice(notice({ body: undefined, lines: [{ en: 'Just this.' }] })).body, { en: 'Just this.' });
  const many = Array.from({ length: 6 }, (_, i) => ({ en: `Line ${i + 1}`, de: 'x'.repeat(240) }));
  assert.equal(cleanNotice(notice({ body: undefined, lines: many })).lines.length, 6);
  for (const bad of [[...many, { en: 'seven' }], [], [{ en: 'ok' }, { de: 'nur Deutsch' }], [{ en: 'ok' }, { en: 'x'.repeat(241) }], [{ en: 'ok' }, 'text'], 'two lines'])
    assert.equal(cleanNotice(notice({ body: undefined, lines: bad })).error, 'bad-lines', JSON.stringify(bad).slice(0, 40));
  // Both at once is a mistake, not a choice.
  assert.equal(cleanNotice(notice({ lines })).error, 'bad-lines');
});

test('a notice with lines is stored, rewritten and handed to the script as lines', (t) => {
  const { notices } = open(t);
  const lines = [{ en: 'One' }, { en: 'Two', de: 'Zwei' }, { en: 'Three' }];
  const { notice: sent } = notices.add('clinch', notice({ body: undefined, lines, style: 'dialog' }));
  assert.deepEqual([sent.lines, sent.body], [lines, undefined]);
  assert.deepEqual(notices.live().clinch.lines, lines);
  // Reworded back to one text, the lines are gone, and the other way round.
  assert.deepEqual(notices.edit(sent.id, notice()).notice.lines, undefined);
  assert.deepEqual(notices.edit(sent.id, notice({ body: undefined, lines: lines.slice(0, 2) })).notice.lines, lines.slice(0, 2));
  assert.equal(notices.live().clinch.body, undefined);
  assert.equal(notices.edit(sent.id, notice({ body: undefined, lines: [] })).error, 'bad-lines');
});

test('one notice is live per app: the newest, for 30 days, until it is taken back', (t) => {
  const { notices, clock } = open(t);
  assert.deepEqual(notices.live(), { clinch: null, stichle: null });
  assert.equal(notices.add('fundus', notice()).error, 'unsupported');
  const first = notices.add('clinch', notice()).notice;
  clock.now = new Date(clock.now.getTime() + DAY);
  const second = notices.add('clinch', notice({ title: { en: 'Tabs' } })).notice;
  assert.equal(notices.live().clinch.title.en, 'Tabs');
  assert.deepEqual(notices.list().map((n) => [n.id, n.live]), [[second.id, true], [first.id, false]]);
  // Taking the newest back doesn't bring the older one out again.
  notices.end(second.id);
  assert.equal(notices.live().clinch, null);
  assert.equal(notices.edit(second.id, notice()).error, 'over');
  notices.add('clinch', notice());
  clock.now = new Date(clock.now.getTime() + 30 * DAY);
  assert.equal(notices.live().clinch, null);
  assert.equal(notices.live().stichle, null);
});

test('a game’s notice says that it belongs on the start page', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const notices = createNotices(db, { apps: () => ['clinch', 'stichle'], start: (slug) => slug === 'stichle', log: () => {} });
  for (const app of notices.apps()) notices.add(app, notice());
  assert.deepEqual([notices.live().clinch.start, notices.live().stichle.start], [undefined, true]);
});

test('rewording keeps the time it went out, so nobody is told twice', (t) => {
  const { notices, clock } = open(t);
  const { id, at } = notices.add('clinch', notice()).notice;
  clock.now = new Date(clock.now.getTime() + DAY);
  const edited = notices.edit(id, notice({ style: 'dialog', body: { en: 'Better words.' } })).notice;
  assert.equal(edited.at, at);
  assert.deepEqual([notices.live().clinch.style, notices.live().clinch.body.en, notices.live().clinch.at], ['dialog', 'Better words.', Date.parse(at)]);
  assert.equal(notices.remove(id).ok, true);
  assert.equal(notices.remove(id).status, 404);
});

test('the script carries the live notice under the app’s host, and only apps that take them', () => {
  const live = { clinch: { at: 5, style: 'banner', title: { en: 'It’s "$&" `new`' }, body: { en: 'b' } } };
  const hosts = byHost(live, (slug) => `${slug}.x`);
  for (const quote of ["'", '"', '`']) {
    const { body, etag } = withHosts(Buffer.from(`return Object(${quote}${NOTICES_TOKEN}${quote})`), { notices: hosts });
    assert.deepEqual(new Function(body.toString())(), { 'clinch.x': live.clinch });
    assert.notEqual(etag, withHosts(Buffer.from(`return Object(${quote}${NOTICES_TOKEN}${quote})`), {}).etag);
  }
  assert.equal(readFileSync(new URL('../widget/feedback.ts', import.meta.url), 'utf8').split(`'${NOTICES_TOKEN}'`).length, 2);
  const catalog = JSON.parse(readFileSync(new URL('../server/catalog.json', import.meta.url), 'utf8'));
  // Every app that takes notices must relay the script, or its notice never shows. A game shows them on
  // its start page only.
  const games = ['taeterle', 'schaetzle', 'vollmond', 'kritzle', 'cdnms', 'stichle', 'stammtisch', 'wuerfle', 'yksi', 'skibbo', 'curveextreme'];
  assert.deepEqual(catalog.apps.filter((a) => a.notices === 'start').map((a) => a.slug), games);
  assert.ok(catalog.apps.every((a) => [undefined, true, 'start'].includes(a.notices)));
  assert.ok(catalog.apps.filter((a) => a.notices).every((a) => a.feedback));
});

test('a draft names its release note, whose sentence is the English text unless it has its own', () => {
  const draft = { note: 'You can choose your tabs.', title: { en: 'Your tabs', de: 'Deine Reiter' }, body: { de: 'Du wählst deine Reiter.' }, href: '/settings' };
  assert.deepEqual(cleanDrafts([draft]), [{ ...draft, body: { en: draft.note, de: draft.body.de } }]);
  assert.equal(cleanDrafts([{ ...draft, body: { en: 'Shorter.' } }])[0].body.en, 'Shorter.');
  // One that can't be used doesn't take the others with it.
  assert.equal(cleanDrafts([{ ...draft, href: '//x' }, null, { note: '' }, draft, { ...draft, title: { en: 'x'.repeat(61) } }]).length, 1);
  for (const nothing of [undefined, null, {}, 'x']) assert.deepEqual(cleanDrafts(nothing), []);
});

test('a starting app announces its drafts with its manifest, and none of them goes out', async (t) => {
  const { notices } = open(t);
  const api = createAppApi({ announce: () => ({ ok: true, problems: [] }) }, { notices });
  const server = http.createServer(async (req, res) => (await api(req, res)) || res.writeHead(404).end());
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => (server.closeAllConnections(), server.close()));
  const start = (slug, list) => fetch(`http://127.0.0.1:${server.address().port}/v1/manifest/${slug}`, { method: 'PUT', body: JSON.stringify({ app: slug, version: 1, settings: {}, ...(list && { notices: list }) }) });
  const draft = { note: 'A note.', title: { en: 'T' }, body: {} };
  assert.equal((await start('clinch', [draft])).status, 204);
  assert.equal(notices.drafts().clinch[0].body.en, 'A note.');
  assert.deepEqual([notices.live().clinch, notices.list()], [null, []]);
  await start('fundus', [draft]);
  assert.equal(notices.drafts().fundus, undefined);
  // The next version's list replaces the last one's.
  await start('clinch');
  assert.deepEqual(notices.drafts().clinch, []);
});

test('the page writes, rewords, takes back and deletes over HTTP', async (t) => {
  const { notices } = open(t);
  const api = createPageApi({ state: () => ({}) }, { notices });
  const server = http.createServer(async (req, res) => (await api(req, res)) || res.writeHead(404).end());
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => (server.closeAllConnections(), server.close()));
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/notices${path}`, { method, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json() };
  };
  const { body } = await call('POST', '', { app: 'clinch', ...notice() });
  assert.equal(body.notice.live, true);
  assert.equal((await call('POST', '', { app: 'verso', ...notice() })).status, 404);
  assert.equal((await call('POST', '', { app: 'clinch', ...notice({ href: '//x' }) })).body.error, 'bad-link');
  assert.equal((await call('PUT', `/${body.notice.id}`, notice({ title: { en: 'New' } }))).body.notice.title.en, 'New');
  assert.equal((await call('POST', `/${body.notice.id}/end`)).body.notice.live, false);
  assert.deepEqual((await call('GET', '')).body.apps, ['clinch', 'stichle']);
  assert.equal((await call('DELETE', `/${body.notice.id}`)).status, 200);
  assert.equal((await call('GET', '/x')).status, 404);
  assert.equal((await call('PATCH', '')).status, 405);
});
