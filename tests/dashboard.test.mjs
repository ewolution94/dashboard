// Values, checks, revisions and revert, and the ETag the apps poll with: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDashboard } from '../server/dashboard.mjs';
import { openStore } from '../server/store.mjs';

const catalog = JSON.parse(readFileSync(new URL('../server/catalog.json', import.meta.url), 'utf8'));
const fixture = (slug) => JSON.parse(readFileSync(new URL(`../fixtures/manifests/${slug}.json`, import.meta.url), 'utf8'));

function fresh() {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-'));
  const store = openStore(path.join(dir, 'dashboard.db'));
  const dashboard = createDashboard(store, { catalog });
  for (const slug of ['yksi', 'aale-spiele', 'cantina', 'kritzle', 'clinch', 'landing']) assert.equal(dashboard.announce(slug, fixture(slug)).ok, true);
  return { store, dashboard, done: () => (store.close(), rmSync(dir, { recursive: true })) };
}

test('a manifest is checked before it is kept, and must name the app it was sent for', () => {
  const { dashboard, store, done } = fresh();
  assert.deepEqual(dashboard.announce('yksi', { app: 'yksi', version: 'x', settings: {} }).problems, ['version must be a whole number from 1']);
  assert.equal(dashboard.announce('stichle', fixture('yksi')).status, 400);
  const partly = dashboard.announce('stichle', { app: 'stichle', version: 2, settings: { lang: { family: true, default: 'fr' }, theme: { family: true } } });
  assert.equal(partly.ok, true);
  assert.deepEqual(Object.keys(store.app('stichle').manifest.settings), ['theme']);
  assert.equal(store.app('stichle').problems.length, 1);
  done();
});

test('a value is checked against the manifest; a bad one, a fixed one or an unknown key is refused', () => {
  const { dashboard, store, done } = fresh();
  assert.equal(dashboard.set('yksi', 'target', 300).status, 422);
  assert.equal(dashboard.set('yksi', 'target', '200').status, 422);
  assert.equal(dashboard.set('yksi', 'nope', true).status, 404);
  assert.equal(dashboard.set('pulse-x', 'theme', 'dark').status, 404);
  assert.equal(dashboard.set('kritzle', 'theme', 'dark').error, 'fixed');
  assert.equal(dashboard.set('family', 'colour', 'red').status, 404);
  const ok = dashboard.set('yksi', 'target', 200, { by: 'me' });
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.revision.scope, ok.revision.key, ok.revision.before, ok.revision.after, ok.revision.by], ['yksi', 'target', null, 200, 'me']);
  assert.deepEqual(store.scope('yksi'), { target: 200 });
  done();
});

test('a value equal to what the app gets anyway is stored as no value, and the same value twice is one revision', () => {
  const { dashboard, store, done } = fresh();
  dashboard.set('yksi', 'target', 200);
  assert.equal(dashboard.set('yksi', 'target', 200).revision, null);
  const back = dashboard.set('yksi', 'target', 500);
  assert.equal(back.revision.after, null, '500 is built-in');
  assert.deepEqual(store.scope('yksi'), {});
  // Yksi's own default language is German: setting German for it changes nothing.
  assert.equal(dashboard.set('yksi', 'lang', 'de').revision, null);
  // Clinch follows the family's sounds… it has none; its theme is its own dark.
  assert.equal(dashboard.set('clinch', 'theme', 'dark').revision, null);
  assert.equal(dashboard.set('family', 'theme', 'system').revision, null, 'system is the family’s built-in');
  dashboard.set('family', 'theme', 'dark');
  // Cantina follows the family: dark for it now changes nothing, light does.
  assert.equal(dashboard.set('cantina', 'theme', 'dark').revision, null);
  assert.equal(dashboard.set('cantina', 'theme', 'light').revision.after, 'light');
  assert.equal(store.history().total, 4, "200, back to 500, the family’s dark, Cantina’s light");
  done();
});

test('since refuses a change made on top of one the page hasn’t seen', () => {
  const { dashboard, done } = fresh();
  const first = dashboard.set('yksi', 'target', 200, { since: 0 });
  assert.equal(first.ok, true);
  const stale = dashboard.set('yksi', 'target', 0, { since: 0 });
  assert.deepEqual([stale.status, stale.current, stale.rev], [409, 200, first.revision.id]);
  assert.equal(dashboard.set('yksi', 'target', 0, { since: first.revision.id }).ok, true);
  done();
});

test('revert puts the value before back as a revision of its own, and refuses one that no longer fits', () => {
  const { dashboard, store, done } = fresh();
  const a = dashboard.set('yksi', 'target', 200).revision;
  const b = dashboard.set('yksi', 'target', 0).revision;
  const undo = dashboard.revert(b.id, { by: 'me' });
  assert.deepEqual([undo.revision.before, undo.revision.after, undo.revision.reverts], [0, 200, b.id]);
  assert.equal(store.value('yksi', 'target').value, 200);
  assert.equal(dashboard.revert(b.id).revision, null, 'already back');
  assert.equal(dashboard.revert(a.id).revision.after, null, 'back to built-in');
  assert.deepEqual(store.scope('yksi'), {});
  // The manifest drops 200: reverting to it is refused.
  dashboard.set('yksi', 'target', 200);
  const c = dashboard.set('yksi', 'target', 0).revision;
  const narrower = fixture('yksi');
  narrower.settings.target.options = [0, 500];
  dashboard.announce('yksi', narrower);
  assert.equal(dashboard.revert(c.id).error, 'no-longer-fits');
  assert.equal(dashboard.revert(9999).status, 404);
  done();
});

test('a key the manifest dropped can still be cleared', () => {
  const { dashboard, store, done } = fresh();
  dashboard.set('yksi', 'stack', true);
  const without = fixture('yksi');
  delete without.settings.stack;
  dashboard.announce('yksi', without);
  assert.equal(dashboard.set('yksi', 'stack', false).status, 404);
  assert.equal(dashboard.set('yksi', 'stack', null).ok, true);
  assert.deepEqual(store.scope('yksi'), {});
  done();
});

test('the ETag moves with the family’s and the app’s own changes only, and answers 304 until then', () => {
  const { dashboard, done } = fresh();
  const first = dashboard.config('yksi');
  assert.deepEqual([first.status, first.body], [200, { family: {}, app: {} }]);
  assert.equal(dashboard.config('yksi', first.etag).status, 304);
  assert.equal(dashboard.set('cantina', 'theme', 'dark').ok, true);
  assert.equal(dashboard.config('yksi', first.etag).status, 304, 'another app’s change');
  dashboard.set('yksi', 'stack', true);
  const second = dashboard.config('yksi', first.etag);
  assert.deepEqual([second.status, second.body.app], [200, { stack: true }]);
  dashboard.set('family', 'motion', 'less');
  const third = dashboard.config('yksi', second.etag);
  assert.deepEqual([third.status, third.body.family], [200, { motion: 'less' }]);
  assert.notEqual(third.etag, second.etag);
  assert.ok(dashboard.state().apps.find((a) => a.slug === 'yksi').seen.at);
  done();
});

test('the landing gets its values resolved here, and an unknown app an empty object', () => {
  const { dashboard, done } = fresh();
  assert.deepEqual(dashboard.resolved('landing').body.selected, ['planum', 'stichle', 'harbor']);
  assert.equal(dashboard.set('landing', 'selected', ['linea', 'stichle']).status, 422, 'a pick is exactly three');
  dashboard.set('landing', 'selected', ['linea', 'stichle', 'harbor']);
  assert.deepEqual(dashboard.resolved('landing').body.selected, ['linea', 'stichle', 'harbor']);
  assert.equal(dashboard.resolved('nobody'), null);
  done();
});

test('state lists every app in the catalogue, announced or not, and the history pages back', () => {
  const { dashboard, done } = fresh();
  for (const target of [0, 200, 500, 0, 200]) dashboard.set('yksi', 'target', target);
  const state = dashboard.state();
  assert.equal(state.apps.length, catalog.apps.length);
  assert.equal(state.apps.find((a) => a.slug === 'folio').manifest, undefined);
  assert.equal(state.values.yksi.target, 200);
  assert.equal(state.revs.yksi.target, state.rev);
  const page = dashboard.history({ scope: 'yksi', limit: 2 });
  assert.deepEqual([page.items.length, page.total], [2, 5]);
  assert.equal(dashboard.history({ scope: 'yksi', before: page.items[1].id }).items.length, 3);
  done();
});

test('an app off the catalogue, with no values, quiet for two minutes, can be forgotten; anything else stays', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-'));
  let clock = Date.parse('2026-12-01T10:00:00Z');
  const now = () => new Date(clock);
  const store = openStore(path.join(dir, 'dashboard.db'), now);
  const dashboard = createDashboard(store, { catalog, now });
  const as = (slug) => ({ ...fixture('yksi'), app: slug });
  for (const slug of ['seriatim', 'newbie']) assert.equal(dashboard.announce(slug, as(slug)).ok, true);
  assert.equal(dashboard.announce('yksi', fixture('yksi')).ok, true);
  const keep = (slug) => dashboard.state().apps.find((a) => a.slug === slug)?.keep;

  // Just started: no app has had the chance to ask yet.
  assert.equal(dashboard.forget('seriatim').error, 'starting');
  clock += 60_000;
  dashboard.config('newbie');
  clock += 90_000;
  // Newbie asked 90 s ago, so it runs; Seriatim never asked since the start.
  assert.deepEqual([keep('newbie'), keep('seriatim'), keep('yksi')], ['running', null, undefined]);
  assert.deepEqual([dashboard.forget('newbie').status, dashboard.forget('newbie').error], [409, 'running']);
  assert.deepEqual([dashboard.forget('yksi').status, dashboard.forget('yksi').error], [409, 'listed']);
  assert.equal(dashboard.forget('nope').status, 404);

  // A value set here keeps it (it would be stranded); back to built-in, it can go.
  dashboard.set('seriatim', 'target', 200);
  assert.equal(dashboard.forget('seriatim').error, 'has-values');
  dashboard.set('seriatim', 'target', null);
  store.putDraft('d'.repeat(22), 'seriatim', 'target', 0, new Date(0).toISOString());
  store.putDraft('y'.repeat(22), 'yksi', 'target', 0, new Date(0).toISOString());
  assert.equal(dashboard.forget('seriatim').ok, true);
  // Its manifest and drafts go, other apps' drafts and its history stay.
  assert.equal(store.app('seriatim'), null);
  assert.equal(store.draft('d'.repeat(22)), null);
  assert.notEqual(store.draft('y'.repeat(22)), null);
  assert.equal(dashboard.history({ scope: 'seriatim' }).total, 2);
  assert.equal(keep('seriatim'), undefined);
  assert.equal(dashboard.forget('seriatim').status, 404);
  // It comes back when it announces again.
  assert.equal(dashboard.announce('seriatim', as('seriatim')).ok, true);
  assert.ok(dashboard.state().apps.some((a) => a.slug === 'seriatim' && a.group === 'other'));

  // Two quiet minutes after its last ask, Newbie can go too.
  clock += 30_000;
  assert.equal(keep('newbie'), null);
  store.close();
  rmSync(dir, { recursive: true });
});

test("a draft is kept for a day after its last change, and putting one clears the older ones", () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-'));
  let at = Date.parse('2026-11-24T10:00:00Z');
  const now = () => new Date(at);
  const store = openStore(path.join(dir, 'dashboard.db'), now);
  const dashboard = createDashboard(store, { catalog, now });
  dashboard.announce('atrium', fixture('atrium'));
  const wall = fixture('atrium').settings.wall.default;
  const [a, b] = ['A'.repeat(22), 'B'.repeat(22)];
  assert.equal(dashboard.putDraft(a, 'atrium', 'wall', wall).ok, true);
  at += 23 * 3_600_000;
  assert.equal(dashboard.draft('atrium', a).key, 'wall');
  at += 2 * 3_600_000;
  assert.equal(dashboard.draft('atrium', a), null);
  assert.ok(store.draft(a), 'still stored until the next draft');
  dashboard.putDraft(b, 'atrium', 'wall', wall);
  assert.equal(store.draft(a), null);
  assert.equal(dashboard.draft('atrium', b).key, 'wall');
  store.close();
  rmSync(dir, { recursive: true });
});
