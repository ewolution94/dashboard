// The Telegram ping's Dashboard side: each app's new and regressed groups wait, are read again, and
// go to Census as one (plans/error-inbox.md, Phase 5). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts } from '../server/alerts.mjs';

function census(status = 202) {
  const sent = [];
  const fetcher = async (url, init) => (sent.push({ url, body: JSON.parse(init.body) }), { ok: status < 300, status });
  return { sent, fetcher };
}

test('an app’s groups wait, then go to Census as one, as they are by then', async () => {
  const groups = new Map([
    [1, { status: 'new', message: 'A broke', count: 3 }],
    [2, { status: 'regressed', message: 'B came back', count: 41 }],
    [3, { status: 'ignored', message: 'C ignored meanwhile', count: 1 }],
    [4, { status: 'new', message: 'D elsewhere', count: 1 }],
  ]);
  const timers = [];
  const { sent, fetcher } = census();
  const alerts = createAlerts({ url: 'http://census:4901/', group: (id) => groups.get(id) ?? null, fetcher, timer: (fn) => timers.push(fn), log: () => {} });
  alerts.add('stichle', { id: 1, status: 'new', at: '2026-12-07T15:32:00.000Z' });
  alerts.add('stichle', { id: 2, status: 'regressed', at: '2026-12-07T15:33:00.000Z' });
  alerts.add('stichle', { id: 3, status: 'new', at: '2026-12-07T15:33:30.000Z' });
  alerts.add('stichle', { id: 1, status: 'new', at: '2026-12-07T15:34:00.000Z' });
  alerts.add('pitcher', { id: 4, status: 'new', at: '2026-12-07T15:35:00.000Z' });
  assert.equal(timers.length, 2, 'one wait per app');
  assert.equal(sent.length, 0);
  groups.get(1).count = 5;
  await timers[0]();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(sent, [
    {
      url: 'http://census:4901/v1/alerts/errors',
      body: {
        site: 'stichle',
        groups: [
          { status: 'new', message: 'A broke', count: 5, at: '2026-12-07T15:32:00.000Z' },
          { status: 'regressed', message: 'B came back', count: 41, at: '2026-12-07T15:33:00.000Z' },
        ],
      },
    },
  ]);
  await alerts.flushAll();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body.site, 'pitcher');
});

test('nothing left to tell, no Census address, or Census down: nothing breaks, one log line', async () => {
  const lines = [];
  const timers = [];
  const { sent, fetcher } = census(503);
  const alerts = createAlerts({ url: 'http://census:4901', group: () => ({ status: 'seen', message: 'x', count: 1 }), fetcher, timer: (fn) => timers.push(fn), log: (l) => lines.push(l) });
  alerts.add('stichle', { id: 1, status: 'new', at: 'x' });
  await alerts.flushAll();
  assert.equal(sent.length, 0, 'seen before the wait was over');
  const down = createAlerts({ url: 'http://census:4901', group: () => ({ status: 'new', message: 'x', count: 1 }), fetcher, timer: () => {}, log: (l) => lines.push(l) });
  down.add('stichle', { id: 1, status: 'new', at: 'x' });
  await down.flushAll();
  down.add('stichle', { id: 2, status: 'new', at: 'x' });
  await down.flushAll();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /503/);
  const off = createAlerts({ url: '', group: () => null, timer: () => assert.fail('no wait without Census') });
  off.add('stichle', { id: 1, status: 'new', at: 'x' });
});
