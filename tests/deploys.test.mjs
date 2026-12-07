// The deploys from Census: read every five minutes, cleaned, newest first; Census down leaves the last
// list and logs once (plans/error-inbox.md, Phase 3). npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeploys } from '../server/deploys.mjs';

const MIN = 60_000;

function census(answers) {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return { ok: next.status === undefined, status: next.status ?? 200, json: async () => next };
  };
  return { asked, fetcher };
}

test('reads Census, keeps a clean list newest first, and asks again after five minutes', async () => {
  const clock = { now: new Date('2026-12-07T12:00:00Z') };
  const { asked, fetcher } = census([
    {
      deploys: [
        { site: 'stichle', ts: Date.parse('2026-12-06T10:00:00Z'), ok: 1, notes: ['  Cards drop back.  ', '', 4] },
        { site: 'pitcher', ts: Date.parse('2026-12-07T09:00:00Z'), ok: 0, notes: null },
        { site: null, ts: 1 },
        { site: 'cantina', ts: 'yesterday' },
      ],
    },
    { deploys: [] },
  ]);
  const deploys = createDeploys({ url: 'http://census:4901/', fetcher, now: () => clock.now, log: () => {} });
  assert.deepEqual(await deploys.list(), [
    { app: 'pitcher', at: '2026-12-07T09:00:00.000Z', ok: false, notes: [] },
    { app: 'stichle', at: '2026-12-06T10:00:00.000Z', ok: true, notes: ['Cards drop back.'] },
  ]);
  assert.equal(asked[0], `http://census:4901/v1/deploys?since=${clock.now.getTime() - 30 * 24 * 3600_000}`);
  clock.now = new Date(clock.now.getTime() + 4 * MIN);
  await deploys.list();
  assert.equal(asked.length, 1, 'kept for five minutes');
  clock.now = new Date(clock.now.getTime() + 2 * MIN);
  assert.deepEqual(await deploys.list(), []);
  assert.equal(asked.length, 2);
});

test('Census down: the last list stays, one line in the log until it answers again', async () => {
  const clock = { now: new Date('2026-12-07T12:00:00Z') };
  const lines = [];
  const { fetcher } = census([{ deploys: [{ site: 'stichle', ts: Date.parse('2026-12-07T10:00:00Z'), ok: true, notes: [] }] }, new Error('ECONNREFUSED'), { status: 500 }, { deploys: [] }]);
  const deploys = createDeploys({ url: 'http://census:4901', fetcher, now: () => clock.now, log: (line) => lines.push(line) });
  const step = () => (clock.now = new Date(clock.now.getTime() + 6 * MIN));
  assert.equal((await deploys.list()).length, 1);
  step();
  assert.equal((await deploys.list()).length, 1);
  step();
  assert.equal((await deploys.list()).length, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /ECONNREFUSED/);
  step();
  assert.deepEqual(await deploys.list(), []);
  assert.match(lines[1], /answers again/);
});

test('no Census address: no request, an empty list; a fixture stands in for the mock', async () => {
  let asked = 0;
  const deploys = createDeploys({ url: '', fetcher: async () => (asked++, { ok: true, json: async () => ({}) }) });
  assert.deepEqual(await deploys.list(), []);
  assert.equal(asked, 0);
  const fixed = createDeploys({ fixture: () => [{ app: 'stichle', at: '2026-12-07T10:00:00.000Z', ok: true, notes: [] }] });
  assert.equal((await fixed.list()).length, 1);
});
