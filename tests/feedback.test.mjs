// Feedback: the intake's checks and limits, the triage (status, merge, split, delete), retention, and
// what is never stored (plans/feedback.md, learnings/privacy-and-security.md). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanPath, createFeedback, ERRORS_TOKEN, LIMITS, OFF_TOKEN, withHosts } from '../server/feedback.mjs';
import { openStore } from '../server/store.mjs';

function open(t, clock = { now: new Date('2026-11-30T12:00:00Z') }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-feedback-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const feedback = createFeedback(store.db, { known: (slug) => ['stichle', 'pitcher'].includes(slug), now: () => clock.now, log: () => {} });
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  return { feedback, dir, clock };
}

const report = (extra = {}) => ({ kind: 'bug', text: 'The cards jump back.', path: '/t', viewport: '390×844', lang: 'de', theme: 'light', browser: 'Safari 18 · iOS', ...extra });

test('a report is kept with its context, and nothing that tells people apart', (t) => {
  const { feedback } = open(t);
  const result = feedback.intake('stichle', report({ contact: '  Jonas  ', errors: ['a', 'b'], ip: '203.0.113.9', userAgent: 'Mozilla/5.0 secret' }), { client: 'abc' });
  assert.equal(result.ok, true);
  const [item] = feedback.list();
  assert.equal(item.status, 'new');
  assert.equal(item.reports.length, 1);
  assert.deepEqual(item.reports[0].context, { path: '/t', viewport: '390×844', lang: 'de', theme: 'light', browser: 'Safari 18 · iOS', errors: ['a', 'b'] });
  assert.equal(item.reports[0].contact, 'Jonas');
  assert.equal(JSON.stringify(item).includes('203.0.113.9'), false);
  assert.equal(JSON.stringify(item).includes('secret'), false);
});

test('the database never holds the sender’s IP, agent or rate-limit hash', (t) => {
  const { feedback, dir } = open(t);
  feedback.intake('stichle', report({ ip: '203.0.113.9', userAgent: 'Mozilla/5.0 secret' }), { client: 'hash-of-sender-1234' });
  for (const file of readdirSync(dir)) {
    const bytes = readFileSync(path.join(dir, file));
    for (const needle of ['203.0.113.9', 'secret', 'hash-of-sender-1234']) {
      assert.equal(bytes.includes(Buffer.from(needle, 'utf8')) || bytes.includes(Buffer.from(needle, 'utf16le')), false, `${needle} in ${file}`);
    }
  }
});

test('the intake refuses what it should, and drops a bot’s report quietly', (t) => {
  const { feedback } = open(t);
  assert.equal(feedback.intake('nope', report()).status, 404);
  assert.equal(feedback.intake('stichle', report({ kind: 'rant' })).error, 'bad-kind');
  assert.equal(feedback.intake('stichle', report({ text: '  a ' })).error, 'too-short');
  assert.equal(feedback.intake('stichle', null).error, 'bad-body');
  assert.deepEqual(feedback.intake('stichle', report({ website: 'http://spam.example' })), { ok: true, id: null });
  assert.equal(feedback.list().length, 0);
  feedback.intake('stichle', report({ text: 'x'.repeat(10_000), viewport: '<script>', lang: 'de\nInjected: yes' }));
  const [item] = feedback.list();
  assert.equal(item.reports[0].text.length, LIMITS.text);
  assert.equal(item.reports[0].context.viewport, '');
  assert.equal(item.reports[0].context.lang, 'de Injected: yes');
});

test('each stored report is handed on for the Telegram message, a bot’s never', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-feedback-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const heard = [];
  const lines = [];
  const feedback = createFeedback(store.db, { known: () => true, onReport: (app, r) => heard.push([app, r]), log: (l) => lines.push(l) });
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  feedback.intake('pitcher', report({ kind: 'idea', text: 'A bigger table.', contact: 'me@example.com' }), { client: 'a' });
  assert.deepEqual(heard, [['pitcher', { id: 1, kind: 'idea', text: 'A bigger table.', contact: 'me@example.com' }]]);
  feedback.intake('pitcher', report({ website: 'spam' }), { client: 'b' });
  feedback.intake('pitcher', report({ text: 'no' }), { client: 'c' });
  assert.equal(heard.length, 1, 'a bot’s report and a refused one tell nobody');
  const broken = createFeedback(store.db, {
    known: () => true,
    onReport: () => {
      throw new Error('Census is away');
    },
    log: (l) => lines.push(l),
  });
  assert.equal(broken.intake('pitcher', report(), { client: 'd' }).ok, true, 'the report is kept even so');
  assert.match(lines.at(-1), /Census is away/);
});

test('a path keeps no key, query or hash', () => {
  assert.equal(cleanPath('/e/k3yABCDEFGHIJ0123456789?x=1#y'), '/e/…');
  assert.equal(cleanPath('/table/settings'), '/table/settings');
  assert.equal(cleanPath('/i/abcdefghijklmnopQRSTuv'), '/i/…', 'a key without a digit');
  assert.equal(cleanPath('/reset/' + 'x'.repeat(64)), '/reset/…');
  assert.equal(cleanPath('javascript:alert(1)'), '/');
});

test('a sender may send five in ten minutes; an app two hundred a day', (t) => {
  const { feedback, clock } = open(t);
  for (let i = 0; i < LIMITS.perClient; i++) assert.equal(feedback.intake('stichle', report(), { client: 'one' }).ok, true);
  assert.equal(feedback.intake('stichle', report(), { client: 'one' }).status, 429);
  assert.equal(feedback.intake('stichle', report(), { client: 'two' }).ok, true);
  clock.now = new Date(clock.now.getTime() + 11 * 60_000);
  assert.equal(feedback.intake('stichle', report(), { client: 'one' }).ok, true);
  for (let i = 0; i < LIMITS.perApp; i++) feedback.intake('pitcher', report(), { client: `c${i}` });
  assert.equal(feedback.intake('pitcher', report(), { client: 'fresh' }).status, 429);
  assert.equal(feedback.intake('stichle', report(), { client: 'fresh' }).ok, true);
});

test('status, kind and note; merge, split and delete', (t) => {
  const { feedback } = open(t);
  const a = feedback.intake('stichle', report({ text: 'First one' })).id;
  const b = feedback.intake('stichle', report({ text: 'Same again' })).id;
  const c = feedback.intake('pitcher', report({ kind: 'idea', text: 'An idea' })).id;
  assert.equal(feedback.update(a, { status: 'planned', note: 'plans/stichle.md' }).ok, true);
  assert.equal(feedback.update(a, { status: 'maybe' }).status, 400);
  assert.equal(feedback.merge(b, a).ok, true);
  assert.equal(feedback.merge(a, a).status, 400);
  let items = feedback.list();
  assert.equal(items.length, 2);
  const merged = items.find((i) => i.id === a);
  assert.deepEqual(merged.reports.map((r) => r.text), ['First one', 'Same again']);
  assert.equal(merged.status, 'planned');
  assert.equal(merged.note, 'plans/stichle.md');
  assert.equal(feedback.update(b, { status: 'done' }).status, 404, 'a merged report has no status of its own');
  assert.deepEqual(feedback.counts(), { new: 1, planned: 1, done: 0, wont: 0 });
  // An item with merged reports goes into another whole.
  assert.equal(feedback.merge(a, c).ok, true);
  items = feedback.list();
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].apps.sort(), ['pitcher', 'stichle']);
  assert.equal(feedback.split(b).ok, true);
  assert.equal(feedback.list().find((i) => i.id === b).status, 'new');
  assert.equal(feedback.remove(c).ok, true);
  assert.deepEqual(feedback.list().map((i) => i.id), [b]);
});

test('closed items go 180 days after they were closed; open ones stay', (t) => {
  const { feedback, clock } = open(t);
  const a = feedback.intake('stichle', report()).id;
  const b = feedback.intake('stichle', report()).id;
  const c = feedback.intake('stichle', report()).id;
  feedback.merge(c, a);
  feedback.update(a, { status: 'done' });
  clock.now = new Date(clock.now.getTime() + 179 * 24 * 3600_000);
  assert.equal(feedback.prune(), 0);
  clock.now = new Date(clock.now.getTime() + 2 * 24 * 3600_000);
  assert.equal(feedback.prune(), 2);
  assert.deepEqual(feedback.list().map((i) => i.id), [b]);
});

test('the button is on by default, off and on again per app that has it, and off refuses reports', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-feedback-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  const feedback = createFeedback(store.db, { known: (slug) => ['stichle', 'pitcher', 'fundus'].includes(slug), supported: (slug) => slug !== 'fundus', log: () => {} });
  assert.deepEqual(feedback.off(), []);
  assert.deepEqual(feedback.setShown('fundus', false), { ok: false, status: 404, error: 'unsupported' });
  assert.equal(feedback.setShown('stichle', false).ok, true);
  assert.equal(feedback.setShown('stichle', false).ok, true, 'twice is once');
  assert.deepEqual(feedback.off(), ['stichle']);
  assert.deepEqual(feedback.intake('stichle', report()), { ok: false, status: 403, error: 'off' });
  assert.equal(feedback.intake('pitcher', report()).ok, true);
  assert.equal(feedback.setShown('stichle', true).ok, true);
  assert.deepEqual(feedback.off(), []);
  assert.equal(feedback.intake('stichle', report()).ok, true);
});

test('the served widget carries the hosts where the button is off and where error reports are on, whatever quotes the build chose', () => {
  for (const quote of ['"', "'", '`']) {
    const built = Buffer.from(`a=${quote}${OFF_TOKEN}${quote};e=${quote}${ERRORS_TOKEN}${quote};`);
    assert.equal(withHosts(built, { off: ['b.x', 'a.x'], errorsOn: ['c.x'] }).body.toString(), 'a=["a.x","b.x"];e=["c.x"];');
    assert.equal(withHosts(built, {}).body.toString(), 'a=[];e=[];');
  }
  const built = Buffer.from(`a=\`${OFF_TOKEN}\`;e=\`${ERRORS_TOKEN}\`;`);
  assert.notEqual(withHosts(built, {}).etag, withHosts(built, { off: ['a.x'] }).etag);
  assert.notEqual(withHosts(built, {}).etag, withHosts(built, { errorsOn: ['a.x'] }).etag);
  assert.equal(withHosts(built, { off: ['a.x'] }).etag, withHosts(built, { off: ['a.x'] }).etag);
  // The widget's source holds each placeholder once, as a plain string the build keeps.
  const source = readFileSync(new URL('../widget/feedback.ts', import.meta.url), 'utf8');
  assert.equal(source.split(`'${OFF_TOKEN}'`).length, 2);
  assert.equal(source.split(`'${ERRORS_TOKEN}'`).length, 2);
});
