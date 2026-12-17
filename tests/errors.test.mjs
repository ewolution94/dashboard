// Script errors: scrubbing, grouping across a rebuild, the switch, limits, regressed, retention, and
// what is never stored (plans/error-inbox.md, learnings/privacy-and-security.md). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanBatch, createErrors, ERROR_LIMITS, fingerprint, scrub, stableFile } from '../server/errors.mjs';
import { openStore } from '../server/store.mjs';

function open(t, { byDefault = (slug) => slug !== 'fundus', clock = { now: new Date('2026-12-07T12:00:00Z') } } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-errors-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const lines = [];
  const errors = createErrors(store.db, {
    apps: () => ['stichle', 'pitcher', 'fundus', 'census'],
    known: (slug) => ['stichle', 'pitcher', 'fundus', 'census'].includes(slug),
    supported: (slug) => slug !== 'census',
    byDefault,
    now: () => clock.now,
    log: (line) => lines.push(line),
  });
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  return { errors, dir, clock, lines };
}

const later = (clock, ms) => (clock.now = new Date(clock.now.getTime() + ms));
const MIN = 60_000;
const DAY = 24 * 3600_000;

const error = (extra = {}) => ({
  type: 'error',
  message: "Cannot read properties of undefined (reading 'addEventListener')",
  frames: [
    { file: '/assets/index-BxY12abc.js', fn: 'mountTable', line: 1, col: 4211 },
    { file: 'other origin' },
  ],
  ...extra,
});
const batch = (errors = [error()], extra = {}) => ({ kind: 'errors', path: '/t/AB12CD34EF56GH78?seat=2', viewport: '390×844', lang: 'de', browser: 'Safari 18 · iOS', online: true, openFor: 125_000, version: '1a2b3c4', errors, ...extra });

test('a message keeps no number, address, key or query, and still names the property', () => {
  assert.equal(scrub('Room 4815162342 not found'), 'Room … not found');
  assert.equal(scrub('No player jonas.weber@otto.example in room'), 'No player … in room');
  assert.equal(scrub('Bad invite k3yABCDEFGHIJ0123456789'), 'Bad invite …');
  assert.equal(scrub('Bad invite abcdefghijklmnopQRSTuv'), 'Bad invite …', 'a key without a digit');
  assert.equal(scrub('Failed to fetch https://pitcher.ewolution.cloud/api/x?token=abc#y'), 'Failed to fetch https://…/api/x…');
  assert.equal(scrub("Cannot read properties of undefined (reading 'addEventListener')"), "Cannot read properties of undefined (reading 'addEventListener')");
  assert.equal(scrub('getBoundingClientRect is not a function'), 'getBoundingClientRect is not a function');
  assert.equal(scrub('Room 1234 not found'), 'Room 1234 not found', 'four digits stay');
  assert.equal(scrub('a\n\n  b'), 'a b');
  assert.equal(scrub('x'.repeat(5000)).length, 1, 'one long run is one …');
  assert.equal(scrub('ab '.repeat(500)).length, ERROR_LIMITS.message);
});

test('a group survives a rebuild: the hash, the line and a minified name may change', () => {
  assert.equal(stableFile('/assets/index-BxY12abc.js'), '/assets/index.js');
  assert.equal(stableFile('/assets/Table-a_9-Zq0x.js'), '/assets/Table.js');
  assert.equal(stableFile('/assets/some-longname.js'), '/assets/some-longname.js');
  assert.equal(stableFile('/app.js'), '/app.js');
  const message = scrub('Room 4815162342 not found');
  const one = fingerprint('stichle', message, { file: '/assets/index-BxY12abc.js', fn: 'Ke', line: 1, col: 4211 });
  const two = fingerprint('stichle', scrub('Room 2718281828 not found'), { file: '/assets/index-Qq77ZZ0p.js', fn: 'zt', line: 1, col: 5100 });
  assert.equal(one, two);
  assert.notEqual(one, fingerprint('pitcher', message, { file: '/assets/index-BxY12abc.js' }), 'another app');
  assert.notEqual(fingerprint('stichle', message, { file: '/assets/index.js', fn: 'mountTable' }), fingerprint('stichle', message, { file: '/assets/index.js', fn: 'mountHand' }), 'another named function');
});

test('a batch keeps own frames only, a clean path, and nothing it was not asked for', () => {
  const clean = cleanBatch(batch([error({ frames: [{ file: 'https://evil.example/x.js', fn: 'f' }, { file: 'extension' }, { file: '/assets/a.js?v=3', fn: 'go<script>', line: 3, col: 'x' }] })], { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 secret' }));
  assert.equal(clean.context.path, '/t/…');
  assert.deepEqual(clean.errors[0].frames, [{ file: 'extension' }, { file: '/assets/a.js', fn: 'go<script>', line: 3 }]);
  assert.deepEqual(clean.errors[0].top, { file: '/assets/a.js', fn: 'go<script>', line: 3 });
  assert.equal(JSON.stringify(clean).includes('203.0.113.9'), false);
  assert.equal(JSON.stringify(clean).includes('secret'), false);
  assert.equal(cleanBatch(batch(Array.from({ length: 50 }, (_, i) => error({ message: `e${i}` })))).errors.length, ERROR_LIMITS.batch);
  assert.equal(cleanBatch(batch([])).error, 'no-errors');
  assert.equal(cleanBatch(batch([{ message: '   ' }, 7])).error, 'no-errors');
  assert.equal(cleanBatch([]).error, 'bad-body');
});

test('reports are on where the catalogue says or the switch was set, and only with the feedback script', (t) => {
  const { errors } = open(t);
  assert.deepEqual(errors.on(), ['stichle', 'pitcher']);
  assert.deepEqual(errors.intake('fundus', batch()), { ok: false, status: 403, error: 'off' });
  assert.deepEqual(errors.intake('census', batch()), { ok: false, status: 403, error: 'off' });
  assert.deepEqual(errors.intake('nope', batch()), { ok: false, status: 404, error: 'unknown-app' });
  assert.deepEqual(errors.setOn('census', true), { ok: false, status: 404, error: 'unsupported' });
  assert.equal(errors.setOn('fundus', true).ok, true);
  assert.equal(errors.setOn('stichle', false).ok, true);
  assert.deepEqual(errors.on(), ['pitcher', 'fundus']);
  assert.equal(errors.intake('fundus', batch()).ok, true);
  assert.deepEqual(errors.intake('stichle', batch()), { ok: false, status: 403, error: 'off' });
});

test('the same error from many pages is one group with every count; another is another', (t) => {
  const { errors, clock } = open(t);
  assert.deepEqual(errors.intake('stichle', batch([error({ count: 3 }), error({ message: 'Room 4815162342 not found' })]), { client: 'a' }), { ok: true, kept: 2 });
  later(clock, MIN);
  errors.intake('stichle', batch([error({ frames: [{ file: '/assets/index-Qq77ZZ0p.js', fn: 'mountTable', line: 1, col: 9 }] })], { version: '9f8e7d6' }), { client: 'b' });
  const groups = errors.list();
  assert.equal(groups.length, 2);
  const [first] = groups;
  assert.equal(first.count, 4);
  assert.equal(first.status, 'new');
  assert.equal(first.file, '/assets/index.js');
  assert.equal(first.fn, 'mountTable');
  assert.equal(first.occurrences.length, 2);
  assert.equal(first.occurrences[0].version, '9f8e7d6', 'newest first');
  assert.equal(first.occurrences[1].count, 3);
  assert.equal(first.occurrences[1].path, '/t/…');
  assert.equal(first.occurrences[1].browser, 'Safari 18 · iOS');
  assert.equal(first.occurrences[1].openFor, 125_000);
  assert.equal(groups[1].message, 'Room … not found');
  assert.deepEqual(errors.counts(), { new: 2, seen: 0, fixed: 0, ignored: 0, regressed: 0 });
});

test('the database never holds the sender’s IP, agent or rate-limit hash, or what the scrubber took', (t) => {
  const { errors, dir } = open(t);
  errors.intake('stichle', batch([error({ message: 'No player jonas.weber@otto.example, invite k3yABCDEFGHIJ0123456789' })], { ip: '203.0.113.9', userAgent: 'Mozilla/5.0 secret' }), { client: 'hash-of-sender-1234' });
  errors.update(errors.list()[0].id, { status: 'fixed' });
  for (const file of readdirSync(dir)) {
    const bytes = readFileSync(path.join(dir, file));
    for (const needle of ['203.0.113.9', 'secret', 'hash-of-sender-1234', 'jonas.weber', 'k3yABCDEFGHIJ0123456789', 'AB12CD34EF56GH78']) {
      assert.equal(bytes.includes(Buffer.from(needle, 'utf8')) || bytes.includes(Buffer.from(needle, 'utf16le')), false, `${needle} in ${file}`);
    }
  }
});

test('a sender may send three batches in ten minutes', (t) => {
  const { errors, clock } = open(t);
  for (let i = 0; i < ERROR_LIMITS.perClient; i++) assert.equal(errors.intake('stichle', batch(), { client: 'one' }).ok, true);
  assert.equal(errors.intake('stichle', batch(), { client: 'one' }).status, 429);
  assert.equal(errors.intake('stichle', batch(), { client: 'two' }).ok, true);
  later(clock, 11 * MIN);
  assert.equal(errors.intake('stichle', batch(), { client: 'one' }).ok, true);
});

test('past 500 occurrences an app’s counts keep rising and its details stop, for a day', (t) => {
  const { errors, clock } = open(t);
  const twenty = Array.from({ length: ERROR_LIMITS.batch }, () => error());
  for (let i = 0; i < ERROR_LIMITS.perAppDay / ERROR_LIMITS.batch; i++) errors.intake('stichle', batch(twenty), { client: `c${i}` });
  assert.deepEqual(errors.intake('stichle', batch(), { client: 'x' }), { ok: true, kept: 0 });
  assert.equal(errors.intake('pitcher', batch(), { client: 'x2' }).kept, 1, 'another app has its own');
  const [group] = errors.list({ recent: 1000 }).filter((g) => g.app === 'stichle');
  assert.equal(group.count, ERROR_LIMITS.perAppDay + 1);
  assert.equal(group.occurrences.length, ERROR_LIMITS.perAppDay);
  later(clock, DAY + MIN);
  assert.equal(errors.intake('stichle', batch(), { client: 'y' }).kept, 1);
});

test('past 100 new groups in a day an app’s new messages are dropped, its old ones still counted', (t) => {
  const { errors, lines } = open(t);
  for (let i = 0; i < ERROR_LIMITS.newGroupsPerAppDay / ERROR_LIMITS.batch; i++) {
    errors.intake('stichle', batch(Array.from({ length: ERROR_LIMITS.batch }, (_, j) => error({ message: `failure number ${String.fromCharCode(97 + i)} ${String.fromCharCode(97 + j)}` }))), { client: `c${i}` });
  }
  assert.equal(errors.list().length, ERROR_LIMITS.newGroupsPerAppDay);
  errors.intake('stichle', batch([error({ message: 'one too many' }), error({ message: 'failure number a a' })]), { client: 'z' });
  assert.equal(errors.list().length, ERROR_LIMITS.newGroupsPerAppDay);
  assert.equal(errors.list().find((g) => g.message === 'failure number a a').count, 2);
  assert.match(lines.at(-1), /1 new groups from stichle dropped/);
});

test('fixed comes back as regressed from a new version, not from a tab left open; ignored stays quiet', (t) => {
  const { errors, clock } = open(t);
  errors.intake('stichle', batch(), { client: 'a' });
  const id = errors.list()[0].id;
  assert.deepEqual(errors.update(id, { status: 'regressed' }), { ok: false, status: 400, error: 'bad-value' });
  assert.deepEqual(errors.update(id, { status: 'gone' }), { ok: false, status: 400, error: 'bad-value' });
  assert.equal(errors.update(id, { status: 'fixed', note: '  fixed in 4e2bb74  ' }).ok, true);
  later(clock, MIN);
  errors.intake('stichle', batch(), { client: 'b' });
  assert.equal(errors.list()[0].status, 'fixed', 'the version it was seen in before the fix');
  errors.intake('stichle', batch([error()], { version: '9f8e7d6' }), { client: 'c' });
  const [group] = errors.list();
  assert.equal(group.status, 'regressed');
  assert.equal(group.note, 'fixed in 4e2bb74');
  assert.equal(group.count, 3);
  assert.equal(errors.update(id, { status: 'ignored' }).ok, true);
  errors.intake('stichle', batch([error()], { version: 'aaaaaaa' }), { client: 'd' });
  assert.equal(errors.list()[0].status, 'ignored');
  assert.equal(errors.list()[0].count, 4);
  assert.equal(errors.list()[0].occurrences.length, 3, 'no details while ignored');
  assert.equal(errors.update(id, { status: 'seen', note: null }).ok, true);
  assert.equal(errors.list()[0].note, '');
  assert.deepEqual(errors.update(999, { status: 'seen' }), { ok: false, status: 404, error: 'not-found' });
});

test('occurrences go after 30 days, a group 90 days after its last one', (t) => {
  const { errors, clock } = open(t);
  errors.intake('stichle', batch(), { client: 'a' });
  errors.intake('pitcher', batch(), { client: 'b' });
  later(clock, 31 * DAY);
  errors.intake('pitcher', batch(), { client: 'c' });
  assert.deepEqual(errors.prune(), { occurrences: 2, groups: 0 });
  assert.equal(errors.list().find((g) => g.app === 'stichle').occurrences.length, 0);
  assert.equal(errors.list().find((g) => g.app === 'pitcher').occurrences.length, 1);
  later(clock, 60 * DAY);
  assert.deepEqual(errors.prune(), { occurrences: 1, groups: 1 });
  assert.deepEqual(errors.list().map((g) => g.app), ['pitcher']);
});

test('an open group: its times, the facts, the last occurrences newest first, and a bug report that matches', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-errors-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  const clock = { now: new Date('2026-12-07T12:00:00Z') };
  const errors = createErrors(store.db, {
    known: () => true,
    byDefault: () => true,
    now: () => clock.now,
    log: () => {},
    bugReports: (slug) => (slug === 'stichle' ? [{ id: 7, status: 'new', text: '\nThe table goes blank.\nOn the iPhone.', errors: ["TypeError: Cannot read properties of undefined (reading 'addEventListener') (index-BxY12abc.js:1)"] }] : []),
  });
  errors.intake('stichle', batch([error({ count: 2 })]), { client: 'a' });
  later(clock, 15 * MIN);
  errors.intake('stichle', batch([error()], { viewport: '1512×900', online: false, openFor: 5_000, browser: 'Chrome 131 · Android', version: '9f8e7d6' }), { client: 'b' });
  const [group] = errors.list();
  const open = errors.detail(group.id);
  assert.deepEqual(open.times, [['2026-12-07T12:00:00.000Z', 2], ['2026-12-07T12:15:00.000Z', 1]]);
  assert.equal(open.facts.total, 3);
  assert.deepEqual(open.facts.screens, [['phone', 2], ['desktop', 1]]);
  assert.deepEqual(open.facts.browsers, [['Safari 18 · iOS', 2], ['Chrome 131 · Android', 1]]);
  assert.equal(open.facts.online, 2);
  assert.deepEqual(open.facts.versions, [['1a2b3c4', 2], ['9f8e7d6', 1]]);
  assert.equal(open.occurrences[0].browser, 'Chrome 131 · Android', 'newest first');
  assert.deepEqual(open.bug, { id: 7, status: 'new', text: 'The table goes blank.' });
  assert.equal(errors.detail(999), null);
  errors.intake('pitcher', batch([error({ message: 'Something else entirely broke' })]), { client: 'c' });
  assert.equal(errors.detail(errors.list().find((g) => g.app === 'pitcher').id).bug, null, 'another app’s reports never match');
});

test('a regressed group remembers when it came back', (t) => {
  const { errors, clock } = open(t);
  errors.intake('stichle', batch(), { client: 'a' });
  const id = errors.list()[0].id;
  errors.update(id, { status: 'fixed' });
  later(clock, DAY);
  errors.intake('stichle', batch([error()], { version: '9f8e7d6' }), { client: 'b' });
  assert.equal(errors.list()[0].regressedAt, clock.now.toISOString());
  later(clock, MIN);
  errors.intake('stichle', batch([error()], { version: '9f8e7d6' }), { client: 'c' });
  assert.equal(errors.list()[0].regressedAt, new Date(clock.now.getTime() - MIN).toISOString(), 'the first time, not the latest');
});

test('each deploy gets its app’s errors the day before and since, up to its next deploy', (t) => {
  const { errors, clock } = open(t);
  errors.intake('stichle', batch([error({ count: 4 })]), { client: 'a' }); // 12:00
  later(clock, 2 * 3600_000);
  errors.intake('stichle', batch([error({ count: 3 })]), { client: 'b' }); // 14:00
  errors.intake('pitcher', batch([error({ count: 9 })]), { client: 'c' });
  later(clock, 2 * 3600_000);
  errors.intake('stichle', batch(), { client: 'd' }); // 16:00
  const deploys = [
    { app: 'stichle', at: '2026-12-07T15:00:00.000Z', ok: true, notes: [] },
    { app: 'stichle', at: '2026-12-07T13:00:00.000Z', ok: true, notes: ['Cards drop back.'] },
    { app: 'cantina', at: '2026-12-07T13:00:00.000Z', ok: true, notes: [] },
  ];
  assert.deepEqual(errors.aroundDeploys(deploys).map((d) => [d.app, d.at.slice(11, 16), d.before, d.since]), [
    ['stichle', '15:00', 7, 1],
    ['stichle', '13:00', 4, 3],
    ['cantina', '13:00', 0, 0],
  ]);
  assert.deepEqual(errors.aroundDeploys(deploys)[1].notes, ['Cards drop back.']);
});

test('ignore messages like this: the group, its twins from the app, and the next ones', (t) => {
  const { errors, clock } = open(t);
  errors.intake('stichle', batch(), { client: 'a' });
  errors.intake('stichle', batch([error({ frames: [{ file: '/assets/other-Qq77ZZ0p.js', fn: 'boot', line: 1, col: 1 }] })]), { client: 'b' });
  errors.intake('pitcher', batch(), { client: 'c' });
  const [one] = errors.list().filter((g) => g.app === 'stichle');
  assert.deepEqual(errors.ignoreLike(one.id), { ok: true, groups: 2 });
  assert.deepEqual(errors.list().map((g) => `${g.app} ${g.status}`).sort(), ['pitcher new', 'stichle ignored', 'stichle ignored']);
  later(clock, MIN);
  errors.intake('stichle', batch([error({ frames: [{ file: '/assets/third-Zz11YY0p.js', fn: 'later', line: 1, col: 1 }] })]), { client: 'd' });
  assert.equal(errors.list().filter((g) => g.app === 'stichle').length, 3);
  assert.ok(errors.list().filter((g) => g.app === 'stichle').every((g) => g.status === 'ignored'), 'a new group with that message starts ignored');
  assert.deepEqual(errors.counts(), { new: 1, seen: 0, fixed: 0, ignored: 3, regressed: 0 });
  assert.deepEqual(errors.ignoreLike(999), { ok: false, status: 404, error: 'not-found' });
});

test('the day’s digest: what became new or came back, never what is ignored or dealt with', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-errors-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  t.after(() => (store.close(), rmSync(dir, { recursive: true })));
  const clock = { now: new Date('2026-12-07T12:00:00Z') };
  const errors = createErrors(store.db, { known: () => true, byDefault: () => true, now: () => clock.now, log: () => {} });
  const today = '2026-12-07T00:00:00.000Z';
  assert.deepEqual(errors.digest(today), [], 'a quiet day');
  errors.intake('stichle', batch([error(), error({ message: 'Another one broke' })]), { client: 'a' });
  errors.intake('stichle', batch(), { client: 'b' });
  assert.deepEqual(errors.digest(today), [
    {
      site: 'stichle',
      groups: [
        { status: 'new', message: "Cannot read properties of undefined (reading 'addEventListener')", count: 2, at: '2026-12-07T12:00:00.000Z' },
        { status: 'new', message: 'Another one broke', count: 1, at: '2026-12-07T12:00:00.000Z' },
      ],
    },
  ], 'the loudest first, a repeat only raising its count');
  assert.deepEqual(errors.digest('2026-12-08T00:00:00.000Z'), [], 'yesterday’s news is not today’s');
  const id = errors.list().find((g) => g.message.startsWith('Cannot')).id;
  errors.update(id, { status: 'fixed' });
  assert.deepEqual(errors.digest(today).flatMap((a) => a.groups.map((g) => g.message)), ['Another one broke'], 'fixed is out');
  later(clock, MIN);
  errors.intake('stichle', batch([error()], { version: '9f8e7d6' }), { client: 'c' });
  const back = errors.digest(today)[0].groups.find((g) => g.status === 'regressed');
  assert.deepEqual([back.message.slice(0, 6), back.at], ['Cannot', '2026-12-07T12:01:00.000Z'], 'it came back, dated when it did');
  errors.update(errors.list().find((g) => g.message === 'Another one broke').id, { status: 'seen' });
  errors.ignoreLike(errors.list().find((g) => g.message === 'Another one broke').id);
  errors.intake('stichle', batch([error({ message: 'Another one broke', frames: [{ file: '/assets/x-Zz11YY0p.js', fn: 'other', line: 1, col: 1 }] })]), { client: 'd' });
  assert.deepEqual(errors.digest(today)[0].groups.map((g) => g.status), ['regressed'], 'seen and ignored stay out');
  assert.equal(errors.group(id).status, 'regressed');
  assert.equal(errors.group(999), null);
});
