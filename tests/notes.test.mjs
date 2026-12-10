// What's new's notes through Census (plans/whats-new.md, Phase 4): listed and corrected on Census's
// internal port, checked here first, Census's refusals passed on, Census down said plainly. npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNotes, notesFixture } from '../server/notes.mjs';

function census(answers) {
  const asked = [];
  const fetcher = async (url, init = {}) => {
    asked.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return { status: next.status ?? 200, json: async () => next.body };
  };
  return { asked, fetcher };
}

const NOTE = { deploy: 7, note: 'Cards drop back.', site: 'stichle', label: 'Stichle', at: 1, hidden: false, text: null };

test('lists and corrects notes on Census, and passes its answers on', async () => {
  const { asked, fetcher } = census([
    { body: { notes: [NOTE] } },
    { body: { note: { ...NOTE, hidden: true } } },
    { status: 404, body: { error: 'no-such-note' } },
    { status: 400, body: { error: 'too-long' } },
    { status: 500, body: {} },
  ]);
  const notes = createNotes({ url: 'http://census:4901/', fetcher });
  assert.deepEqual(await notes.list(), { ok: true, notes: [NOTE] });
  assert.deepEqual(await notes.fix({ deploy: 7, note: 'Cards drop back.', hidden: true, extra: 'dropped' }), { ok: true, note: { ...NOTE, hidden: true } });
  assert.deepEqual(asked[1], { url: 'http://census:4901/v1/notes', method: 'PUT', body: { deploy: 7, note: 'Cards drop back.', hidden: true } });
  assert.equal((await notes.fix({ deploy: 7, note: 'Not there.', hidden: true })).status, 404);
  assert.deepEqual(await notes.fix({ deploy: 7, note: 'Cards drop back.', text: 'x' }), { ok: false, status: 400, error: 'too-long' });
  assert.equal((await notes.fix({ deploy: 7, note: 'Cards drop back.', text: null })).status, 502);
  assert.equal(asked.length, 5);
});

test('refuses a bad correction without asking Census, and says when Census is away', async () => {
  const { asked, fetcher } = census([new Error('connect ECONNREFUSED')]);
  const notes = createNotes({ url: 'http://census:4901', fetcher });
  assert.equal((await notes.fix({ deploy: '7', note: 'x' })).error, 'bad-note');
  assert.equal((await notes.fix({ deploy: 7, note: '' })).error, 'bad-note');
  assert.equal((await notes.fix({ deploy: 7, note: 'x', hidden: 'yes' })).error, 'bad-hidden');
  assert.equal((await notes.fix({ deploy: 7, note: 'x', text: 4 })).error, 'bad-text');
  assert.equal((await notes.fix({ deploy: 7, note: 'x', text: 'y'.repeat(301) })).error, 'too-long');
  assert.equal(asked.length, 0);
  assert.deepEqual(await notes.list(), { ok: false, status: 502, error: 'census' });
  assert.deepEqual(await createNotes({ url: '' }).list(), { ok: false, status: 503, error: 'no-census' });
});

test("the mock's stand-in corrects like Census: as shipped means no correction", async () => {
  const notes = createNotes({ fixture: notesFixture(0) });
  const first = (await notes.list()).notes[0];
  const reworded = await notes.fix({ deploy: first.deploy, note: first.note, text: '  New   words. ' });
  assert.equal(reworded.note.text, 'New words.');
  assert.equal((await notes.fix({ deploy: first.deploy, note: first.note, text: first.note })).note.text, null);
  assert.equal((await notes.fix({ deploy: 1, note: 'nope', hidden: true })).status, 404);
});
