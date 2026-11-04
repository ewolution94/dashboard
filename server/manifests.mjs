// Manifests Dashboard reads itself, for apps that can't announce one: the landing is Caddy and
// static files, with no server to send PUT /v1/manifest. Its manifest is a file it serves
// (`/ewo.config.json`, built from its rows), and a catalogue entry's `manifest` says where Dashboard
// finds it on the shared Docker network. Each is read at start and every ten minutes (30 s after a
// failed read), and announced like any app's when it changed; a failed read keeps the last one, so
// the landing's values keep resolving while it restarts.

import { checkManifest } from '../vendor/ewo/elements/config-core.js';

const MAX_BYTES = 256 * 1024;
export const EVERY_MS = 10 * 60 * 1000;
/** After a failed read (the landing restarting, or not up yet when Dashboard starts). */
export const RETRY_MS = 30 * 1000;

/**
 * Where each app's manifest is read: the catalogue's `manifest` URLs, then DASHBOARD_MANIFESTS
 * over them (`landing=http://127.0.0.1:5995/ewo.config.json,…`, for a local run).
 */
export function manifestSources(catalog, override = '') {
  const sources = Object.fromEntries(catalog.apps.filter((a) => a.manifest).map((a) => [a.slug, a.manifest]));
  for (const pair of override.split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) sources[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return sources;
}

/**
 * @param {ReturnType<import('./dashboard.mjs').createDashboard>} dashboard
 * @param {ReturnType<import('./store.mjs').openStore>} store
 * @param {Record<string, string>} sources slug → URL
 */
export function createManifestReader(dashboard, store, sources, { fetch = globalThis.fetch, log = console } = {}) {
  // An app whose last read failed: its next failure isn't logged again, its next success is.
  const failing = new Set();

  async function read(slug, url) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      if (body.length > MAX_BYTES) throw new Error('larger than 256 KB');
      const raw = JSON.parse(body);
      const checked = checkManifest(raw);
      const changed = JSON.stringify(checked.manifest) !== JSON.stringify(store.app(slug)?.manifest);
      if (changed) {
        const result = dashboard.announce(slug, raw);
        if (!result.ok) throw new Error(`${result.error}: ${(result.problems ?? []).join('; ')}`);
        if (result.problems.length) log.warn(`manifest ${slug}: ${result.problems.join('; ')}`);
      }
      if (failing.delete(slug) || changed) log.log(`manifest ${slug}: ${changed ? 'read' : 'unchanged'} from ${url}`);
      return changed ? 'changed' : 'same';
    } catch (err) {
      if (!failing.has(slug)) log.warn(`manifest ${slug}: ${url}: ${err.message}; keeping the last one`);
      failing.add(slug);
      return 'failed';
    }
  }

  return {
    /** Every source once; resolves to slug → 'changed' | 'same' | 'failed'. */
    async readAll() {
      const entries = Object.entries(sources);
      const results = await Promise.all(entries.map(([slug, url]) => read(slug, url)));
      return Object.fromEntries(entries.map(([slug], i) => [slug, results[i]]));
    },
  };
}
