// What Dashboard does, apart from HTTP: takes the apps' manifests, hands each app its values, and
// changes values one revision at a time. Every value is checked against the manifest (Folio's
// config-core) before it's saved; the app checks it again when it arrives.

import { FAMILY, builtIn, check, checkManifest, isFamilyRef, resolve, specOf } from '../vendor/ewo/elements/config-core.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** A draft the page hasn't touched for this long is gone: its preview says so. */
const DRAFT_MS = 24 * 3_600_000;
/** A running app asks for its values every 15 s: one quiet this long has stopped (or was renamed). */
const QUIET_MS = 2 * 60_000;
const fail = (status, error, extra = {}) => ({ ok: false, status, error, ...extra });

/**
 * @param {ReturnType<import('./store.mjs').openStore>} store
 * @param {{ catalog: { groups: object[], apps: object[] }, ops?: () => object, now?: () => Date }} options
 */
export function createDashboard(store, { catalog, ops = () => ({}), now = () => new Date() }) {
  // When each app last asked for its values, and what it got: memory only, it's a live readout.
  const seen = new Map();
  const started = now().getTime();
  const listed = new Set(catalog.apps.map((a) => a.slug));

  /**
   * Why an app can't be forgotten, or null when it can: one that isn't in the catalogue, holds no
   * values and has stopped asking for them (a renamed or retired app). An app forgotten while it ran
   * would only announce itself again at its next start, so a recent ask keeps it, and so does a
   * Dashboard that started too recently to know.
   */
  function keeps(slug) {
    if (listed.has(slug)) return 'listed';
    if (!store.app(slug)) return 'unknown-app';
    if (Object.keys(store.scope(slug)).length) return 'has-values';
    const at = seen.get(slug)?.at;
    if (at && now().getTime() - Date.parse(at) < QUIET_MS) return 'running';
    if (!at && now().getTime() - started < QUIET_MS) return 'starting';
    return null;
  }

  /** The spec a value of `key` in `scope` is checked against, or why there's none. */
  function specFor(scope, key) {
    if (scope === 'family') return FAMILY[key] ? { spec: FAMILY[key] } : { error: 'unknown-key' };
    const app = store.app(scope);
    if (!app) return { error: 'unknown-app' };
    const own = app.manifest.settings[key];
    if (!own) return { error: 'unknown-key', orphan: true };
    if (isFamilyRef(own) && own.fixed !== undefined) return { error: 'fixed' };
    return { spec: specOf(key, own), own, manifest: app.manifest };
  }

  /** What the key would be without a value set here: an equal value is stored as no value at all. */
  function baseOf(scope, key, found) {
    if (scope === 'family') return found.spec.default;
    const values = { family: store.scope('family'), app: { ...store.scope(scope) } };
    delete values.app[key];
    return resolve({ ...found.manifest, settings: { [key]: found.own } }, values).values[key];
  }

  const etagFor = (slug) => `"${store.instance}-r${store.lastFor(slug)}"`;

  return {
    /** PUT /v1/manifest/<slug>: the app says which settings it takes. */
    announce(slug, raw) {
      const { ok, manifest, problems } = checkManifest(raw);
      if (!ok) return fail(400, 'invalid-manifest', { problems });
      if (manifest.app !== slug) return fail(400, 'invalid-manifest', { problems: [`app is "${manifest.app}", the URL says "${slug}"`] });
      store.putApp(slug, manifest, problems);
      return { ok: true, problems };
    },

    /** GET /v1/config/<slug>: the family's values and the app's own, as stored (the app resolves them). */
    config(slug, ifNoneMatch) {
      const etag = etagFor(slug);
      seen.set(slug, { at: now().toISOString(), etag });
      if (ifNoneMatch === etag) return { status: 304, etag };
      return { status: 200, etag, body: { family: store.scope('family'), app: store.scope(slug) } };
    },

    /** GET /v1/resolved/<slug>: for an app without a server (the landing), the values resolved here. */
    resolved(slug) {
      const app = store.app(slug);
      if (!app) return null;
      seen.set(slug, { at: now().toISOString(), etag: etagFor(slug) });
      return { etag: etagFor(slug), body: resolve(app.manifest, { family: store.scope('family'), app: store.scope(slug) }).values };
    },

    /** Everything the page needs in one answer; small (a few dozen manifests). */
    state() {
      const { values, revs } = store.values();
      const manifests = Object.fromEntries(store.apps().map((a) => [a.slug, { manifest: a.manifest, problems: a.problems, announcedAt: a.announcedAt }]));
      // An app that announced itself but isn't in the catalogue still gets a row (as "other"), and
      // `keep`: why it can't be forgotten, or null when it can.
      const apps = [
        ...catalog.apps,
        ...Object.keys(manifests)
          .filter((slug) => !listed.has(slug))
          .map((slug) => ({ slug, name: slug, host: `${slug}.ewolution.cloud`, group: 'other', keep: keeps(slug) })),
      ].map((a) => ({ ...a, ...manifests[a.slug], seen: seen.get(a.slug) ?? null }));
      return { groups: catalog.groups, apps, values, revs, rev: store.lastRevision(), ops: ops() };
    },

    /**
     * One value set, or unset with `value: null`. `since` is the revision of the value the page last
     * saw for this key (0 for none): when someone else changed it in between, nothing is saved.
     */
    set(scope, key, value, { since, by = null } = {}) {
      const current = store.value(scope, key);
      if (since !== undefined && (current?.rev ?? 0) !== since) return fail(409, 'changed', { current: current?.value ?? null, rev: current?.rev ?? 0 });
      const found = specFor(scope, key);
      if (found.error && !(found.orphan && value === null)) return fail(found.error === 'fixed' ? 422 : 404, found.error);
      let next;
      if (value !== null) {
        next = check(found.spec, value);
        if (next === undefined) return fail(422, 'invalid');
        if (same(next, baseOf(scope, key, found))) next = undefined;
      }
      if (same(next, current?.value)) return { ok: true, revision: null };
      return { ok: true, revision: store.change(scope, key, current?.value, next, { by }) };
    },

    /** Puts back the value a revision replaced, as a revision of its own. */
    revert(id, { by = null } = {}) {
      const target = store.revision(id);
      if (!target) return fail(404, 'unknown-revision');
      const current = store.value(target.scope, target.key);
      const back = target.before ?? undefined;
      if (back !== undefined) {
        const found = specFor(target.scope, target.key);
        if (found.error || check(found.spec, back) === undefined) return fail(422, 'no-longer-fits');
      }
      if (same(back, current?.value)) return { ok: true, revision: null };
      return { ok: true, revision: store.change(target.scope, target.key, current?.value, back, { reverts: id, by }) };
    },

    /**
     * The page's draft of an app's value, for the app's preview (Atrium opens with ?draft=<id>).
     * Checked like a value, and stored resolved: null (back to built-in) is the value the app would
     * fall back to. It never reaches the app's values and leaves no revision.
     */
    putDraft(id, scope, key, value) {
      if (scope === 'family') return fail(404, 'unknown-app');
      const found = specFor(scope, key);
      if (found.error) return fail(found.error === 'fixed' ? 422 : 404, found.error);
      const next = value === null ? baseOf(scope, key, found) : check(found.spec, value);
      if (next === undefined) return fail(422, 'invalid');
      store.putDraft(id, scope, key, next, new Date(now().getTime() - DRAFT_MS).toISOString());
      return { ok: true };
    },

    /** Applied or discarded: its preview says it's over. */
    dropDraft(id) {
      store.dropDraft(id);
      return { ok: true };
    },

    /** GET /v1/draft/<slug>/<id>: the draft for that app's preview, or null (unknown, another app's, too old). */
    draft(slug, id) {
      const draft = store.draft(id);
      if (!draft || draft.scope !== slug || now().getTime() - Date.parse(draft.updatedAt) > DRAFT_MS) return null;
      return { key: draft.key, value: draft.value, at: draft.updatedAt };
    },

    /** DELETE /api/apps/<slug>: a renamed or retired app's row goes (see `keeps`). It comes back if it announces again. */
    forget(slug) {
      const why = keeps(slug);
      if (why) return fail(why === 'unknown-app' ? 404 : 409, why);
      store.forgetApp(slug);
      seen.delete(slug);
      return { ok: true };
    },

    history: (options) => store.history(options),

    /** The built-in value of an app's setting, for the page's "Back to built-in". */
    builtIn(slug, key) {
      const app = store.app(slug);
      const spec = app?.manifest.settings[key];
      return spec ? builtIn(key, spec) : undefined;
    },

    snapshot() {
      return { at: now().toISOString(), instance: store.instance, rev: store.lastRevision(), apps: store.apps(), values: store.values().values };
    },
  };
}
