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
  const a = send('stichle', 'bug', 'Die Karten springen nach dem dritten Stich zurück in die Hand, obwohl ich sie gelegt hatte.', { path: '/t', errors: ['TypeError: Cannot read properties of undefined (reading "seat") (index-B2x.js:1)'] });
  const b = send('stichle', 'bug', 'Cards jump back into my hand sometimes after a trick.', { lang: 'en', viewport: '1440×900', browser: 'Chrome 142 · macOS', path: '/t' });
  feedback.merge(b, a);
  send('wuerfle', 'idea', 'Könnte man die Würfel auch schütteln, statt zu schnippen? Am Handy wäre das lustig.', {}, 'Jonas aus dem Nachmittagstermin');
  const c = send('pitcher', 'bug', 'The waveform stays empty for a 2 hour set.', { lang: 'en', viewport: '1512×982', browser: 'Safari 18 · macOS', theme: 'dark' });
  feedback.update(c, { status: 'planned', note: 'Probably the worker’s memory limit; plans/pitcher.md, long files.' });
  const d = send('fundus', 'idea', 'A tool to strip the EXIF data from a whole folder of photos at once.', { lang: 'en' });
  feedback.update(d, { status: 'done', note: 'Batch mode in Metadata, round 4.' });
  send('cdnms', 'idea', 'Ein Timer für die Hinweisrunde wäre super.', { viewport: '1280×720', browser: 'Edge 142 · Windows' });
}
