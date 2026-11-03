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
