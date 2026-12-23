// The mock: Dashboard as it will look with the family announced. Every manifest in fixtures/manifests
// is announced the way an app would announce it, and with `examples` a few changes are made, so
// History and the dots have something to show. Its database lives in .dev/mock and starts fresh.

import { readdirSync, readFileSync } from 'node:fs';

const FIXTURES = new URL('../fixtures/', import.meta.url);

export function seedMock(dashboard, { examples = true } = {}) {
  for (const file of readdirSync(new URL('manifests/', FIXTURES)).filter((f) => f.endsWith('.json')).sort()) {
    const manifest = JSON.parse(readFileSync(new URL(`manifests/${file}`, FIXTURES), 'utf8'));
    const result = dashboard.announce(manifest.app, manifest);
    if (!result.ok) throw new Error(`fixture ${file}: ${result.problems.join('; ')}`);
  }
  if (!examples) return;
  const by = 'mock@ewolution.cloud';
  const games = dashboard.state().apps.find((a) => a.slug === 'aale-spiele').manifest.settings.games.ids;
  dashboard.set('aale-spiele', 'games', games.map(({ id }) => ({ id, on: id !== 'haxball' })), { by });
  dashboard.set('yksi', 'target', 200, { by });
  dashboard.set('wuerfle', 'bots', 'master', { by });
}

export const opsFixture = () => JSON.parse(readFileSync(new URL('ops.json', FIXTURES), 'utf8'));

/** A few reports as the apps' visitors would send them, so the Feedback page has something to show. */
export function seedFeedback(feedback) {
  const send = (app, kind, text, context = {}, contact = '') =>
    feedback.intake(app, { kind, text, contact, path: '/', viewport: '390×844', lang: 'de', theme: 'light', browser: 'Safari 18 · iOS', ...context }).id;
  const a = send('stichle', 'bug', 'Die Karten springen nach dem dritten Stich zurück in die Hand, obwohl ich sie gelegt hatte.', { path: '/t', errors: ["TypeError: Cannot read properties of undefined (reading 'suit') (table-9c1eA2x7.js:1)"] });
  const b = send('stichle', 'bug', 'Cards jump back into my hand sometimes after a trick.', { lang: 'en', viewport: '1440×900', browser: 'Chrome 142 · macOS', path: '/t' });
  feedback.merge(b, a);
  send('wuerfle', 'idea', 'Könnte man die Würfel auch schütteln, statt zu schnippen? Am Handy wäre das lustig.', {}, 'Jonas aus dem Nachmittagstermin');
  const c = send('pitcher', 'bug', 'The waveform stays empty for a 2 hour set.', { lang: 'en', viewport: '1512×982', browser: 'Safari 18 · macOS', theme: 'dark' });
  feedback.update(c, { status: 'planned', note: 'Probably the worker’s memory limit; plans/pitcher.md, long files.' });
  const d = send('fundus', 'idea', 'A tool to strip the EXIF data from a whole folder of photos at once.', { lang: 'en' });
  feedback.update(d, { status: 'done', note: 'Batch mode in Metadata, round 4.' });
  send('cdnms', 'idea', 'Ein Timer für die Hinweisrunde wäre super.', { viewport: '1280×720', browser: 'Edge 142 · Windows' });
}

/**
 * A week of errors as the Errors page will see them (the design's data, plans/error-inbox/final.html):
 * a group that came back after Stichle's deploy, stale tabs after Würfle's, a one-off in Linea, two
 * ongoing ones, a fixed and an ignored one. `clock.now` is moved while seeding; the deploys it returns
 * stand in for Census's.
 */
export function seedErrors(errors, clock) {
  const real = Date.now();
  const H = 3600_000;
  const MIN = 60_000;
  const ago = (ms) => new Date(real - ms);
  const deploys = [
    { app: 'stichle', at: ago(1.4 * H), notes: ['Cards drop back with a tap outside the hand.'] },
    { app: 'wuerfle', at: ago(5.75 * H), notes: ['The block shows the bonus as soon as it is reached.'] },
    { app: 'pitcher', at: ago(7.2 * H), notes: ['The waveform loads for sets over two hours.'] },
    { app: 'linea', at: ago(18.2 * H), notes: ['Lanes can be folded away.'] },
    { app: 'cantina', at: ago(53 * H), notes: ['Prices show with the allergens.'] },
    { app: 'stichle', at: ago(101 * H), notes: ['The big screen shows the trick that was just won.'] },
    { app: 'kritzle', at: ago(124 * H), notes: ['The gallery keeps the last ten rounds.'] },
  ];
  for (const app of ['stichle', 'wuerfle', 'pitcher', 'linea', 'yksi', 'kritzle', 'cdnms', 'cantina']) errors.setOn(app, true);
  const send = (app, at, error, context = {}) => {
    clock.now = at;
    errors.intake(app, { kind: 'errors', path: '/t/AB12CD34EF56GH78', viewport: '390×844', lang: 'de', browser: 'Safari 18 · iOS', online: true, openFor: 12 * MIN, ...context, errors: [error] });
  };
  const frame = (file, fn, col = 4211) => ({ file: `/assets/${file}`, fn, line: 1, col });
  const id = (app, message) => errors.list().find((g) => g.app === app && g.message.startsWith(message))?.id;

  // Stichle: fixed on the 28th, back six minutes after today's deploy.
  const suit = { message: "TypeError: Cannot read properties of undefined (reading 'suit')", frames: [frame('table-9c1eA2x7.js', 'playCard', 48211), frame('table-9c1eA2x7.js', 'onDrop', 51307)] };
  send('stichle', ago(9 * 24 * H), suit, { version: 'old0B2x7' });
  errors.update(id('stichle', 'TypeError: Cannot read'), { status: 'fixed', note: 'The drop handler reads the hand after it was cleared.' });
  const browsers = ['Safari 18 · iOS', 'Safari 18 · iOS', 'Safari 18 · iOS', 'Chrome 131 · Android'];
  for (let i = 0; i < 41; i++) send('stichle', ago(1.3 * H - i * 1.8 * MIN), { ...suit, count: 1 }, { version: '9c1eA2x7', browser: browsers[i % 4], viewport: i % 9 === 0 ? '1512×982' : '393×852', openFor: (4 + (i % 30)) * MIN, path: i % 12 === 0 ? '/' : '/t/AB12CD34EF56GH78' });
  // Würfle: tabs from before the deploy ask for a chunk that's gone.
  const chunk = { type: 'chunk', message: 'TypeError: Failed to fetch dynamically imported module: https://wuerfle.ewolution.cloud/assets/Block-3f9aQ1z8.js', frames: [frame('index-77c0Pp2a.js', 'loadBlock', 20411)] };
  for (let i = 0; i < 23; i++) send('wuerfle', ago(5.65 * H - i * 6 * MIN), chunk, { version: '77c0Pp2a', openFor: (2 + (i % 4)) * H, browser: i % 3 ? 'Safari 18 · iOS' : 'Chrome 131 · Windows', viewport: i % 3 ? '390×844' : '1920×1080' });
  // Linea: once, after Sunday's deploy.
  send('linea', ago(16.7 * H), { type: 'error', message: 'RangeError: Maximum call stack size exceeded', frames: [frame('editor-41aaK9c2.js', 'layoutLanes', 3301), frame('editor-41aaK9c2.js', 'layoutLanes', 3388)] }, { path: '/e/k3yABCDEFGHIJ0123456789', browser: 'Firefox 133 · Windows', viewport: '1920×1080', openFor: 40 * MIN });
  // Yksi: ongoing, Safari 17 on a Mac only.
  const pointer = { message: "TypeError: null is not an object (evaluating 'e.dataset')", frames: [frame('game-7d02Ra1b.js', 'onPointerUp', 7710)] };
  for (const h of [140, 98, 97, 75, 74]) send('yksi', ago(h * H), pointer, { browser: 'Safari 17 · macOS', viewport: '1280×800' });
  errors.update(id('yksi', 'TypeError: null'), { status: 'seen', note: 'A drag that ends outside the window.' });
  // Kritzle: the reconnect gives up loudly while offline.
  const abort = { type: 'rejection', message: 'AbortError: The operation was aborted.', frames: [frame('room-0be3Lm4n.js', 'reconnect', 12020)] };
  for (let i = 0; i < 112; i++) send('kritzle', ago((160 - i * 1.4) * H), abort, { online: i % 11 === 0, browser: i % 2 ? 'Safari 18 · iOS' : 'Chrome 131 · Android', viewport: i % 3 ? '412×915' : '1440×900', path: '/r/QWERTY12345678ZX' });
  errors.update(id('kritzle', 'AbortError'), { status: 'seen' });
  // CDNMS: fixed on Thursday, nothing since.
  for (const h of [150, 149, 148, 125]) send('cdnms', ago(h * H), { message: 'Error: Room 4815162342 not found', frames: [frame('lobby-11b2Hh7k.js', 'joinRoom', 880)] });
  errors.update(id('cdnms', 'Error: Room'), { status: 'fixed', note: 'Codes are matched without case now.' });
  // Pitcher: Safari wants a tap before sound; ignored.
  for (const h of [160, 140, 139, 90, 89, 88, 60, 8, 7.5]) send('pitcher', ago(h * H), { type: 'rejection', message: "NotAllowedError: play() failed because the user didn't interact with the document first.", frames: [frame('player-5e10Tt3u.js', 'autoplay', 402)] });
  errors.update(id('pitcher', 'NotAllowedError'), { status: 'ignored' });
  clock.now = null;
  return () => deploys.map((d) => ({ ...d, at: d.at.toISOString(), ok: true }));
}

/** What Clinch would announce: the words for telling its visitors about one of the mock's notes. */
export const noticeDraftsFixture = () => [
  {
    note: 'Opening a team’s row in the standings no longer stretches the division card next to it.',
    title: { en: 'Calmer standings', de: 'Ruhigere Tabelle' },
    body: { de: 'Wenn du ein Team in der Tabelle öffnest, wächst die Karte daneben nicht mehr mit.' },
    href: '/',
  },
  {
    note: 'A Stats tab shows each team’s leaders and ranks.',
    title: { en: 'Stats for every team', de: 'Statistik für jedes Team' },
    body: { de: 'Ein neuer Tab „Statistik“ zeigt die Besten jedes Teams und ihre Plätze.' },
    href: '/stats',
  },
];
