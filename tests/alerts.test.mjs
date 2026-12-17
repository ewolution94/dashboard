// The Telegram messages' Dashboard side: a report as it comes in, the day's errors in the evening,
// both through Census (plans/error-inbox.md, Phase 5; plans/feedback.md). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts } from '../server/alerts.mjs';

function census(status = 202) {
  const sent = [];
  const fetcher = async (url, init) => (sent.push({ url, body: JSON.parse(init.body) }), { ok: status < 300, status });
  return { sent, fetcher };
}

test('a report goes to Census as it comes in', async () => {
  const { sent, fetcher } = census();
  const alerts = createAlerts({ url: 'http://census:4901/', fetcher, log: () => {} });
  assert.deepEqual(await alerts.report('pitcher', { id: 7, kind: 'bug', text: 'the waveform stays empty', contact: 'me@example.com' }), { sent: 1 });
  assert.deepEqual(sent, [
    {
      url: 'http://census:4901/v1/alerts/feedback',
      body: { site: 'pitcher', kind: 'bug', text: 'the waveform stays empty', contact: 'me@example.com' },
    },
  ]);
  await alerts.report('stichle', { id: 8, kind: 'idea', text: 'a bigger table' });
  assert.deepEqual(sent[1].body, { site: 'stichle', kind: 'idea', text: 'a bigger table', contact: null });
});

test('the day’s errors go as one message, and a quiet day sends none', async () => {
  const day = [
    { site: 'stichle', groups: [{ status: 'new', message: 'A broke', count: 5, at: '2026-12-17T15:32:00.000Z' }] },
    { site: 'pitcher', groups: [{ status: 'regressed', message: 'B came back', count: 41, at: '2026-12-17T15:33:00.000Z' }] },
  ];
  const { sent, fetcher } = census();
  const alerts = createAlerts({ url: 'http://census:4901', digest: () => day, fetcher, log: () => {} });
  assert.deepEqual(await alerts.sendDigest('2026-12-17T00:00:00.000Z'), { sent: 1 });
  assert.deepEqual(sent, [{ url: 'http://census:4901/v1/alerts/errors', body: { apps: day } }]);
  const quiet = createAlerts({ url: 'http://census:4901', digest: () => [], fetcher, log: () => {} });
  assert.deepEqual(await quiet.sendDigest('2026-12-17T00:00:00.000Z'), { sent: 0 });
  assert.equal(sent.length, 1);
});

test('no Census address, Census down, or a digest that throws: nothing breaks, one log line', async () => {
  const lines = [];
  const { sent, fetcher } = census(503);
  const down = createAlerts({ url: 'http://census:4901', digest: () => [{ site: 'stichle', groups: [{ status: 'new', message: 'x', count: 1, at: 'x' }] }], fetcher, log: (l) => lines.push(l) });
  assert.deepEqual(await down.sendDigest('x'), { sent: 0 });
  await down.report('stichle', { kind: 'bug', text: 'x' });
  assert.equal(lines.length, 1, 'the second failure in a row says nothing');
  assert.match(lines[0], /503/);
  const broken = createAlerts({
    url: 'http://census:4901',
    digest: () => {
      throw new Error('no table');
    },
    fetcher,
    log: (l) => lines.push(l),
  });
  assert.deepEqual(await broken.sendDigest('x'), { sent: 0 });
  assert.match(lines.at(-1), /no table/);
  const off = createAlerts({ url: '', digest: () => [{ site: 'stichle', groups: [{}] }], fetcher: () => assert.fail('nothing is sent without Census') });
  assert.deepEqual(await off.sendDigest('x'), { sent: 0 });
  assert.deepEqual(await off.report('stichle', { kind: 'bug', text: 'x' }), { sent: 0 });
  assert.equal(sent.length, 2, 'both failures did reach the fetcher');
});
