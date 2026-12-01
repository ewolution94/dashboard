// Dashboard's state, in one SQLite file on /data: each app's manifest as it last announced it, the
// values set here (the family's and each app's), and every change as a revision. Values start empty:
// nothing set means every app runs on its built-in defaults. A draft is a value the page hasn't
// applied yet, kept for the app's preview (Atrium's ?draft=); it never reaches the app's values.

import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS apps (
    slug TEXT PRIMARY KEY,
    manifest TEXT NOT NULL,          -- JSON, as checked (config-core's checkManifest)
    version INTEGER NOT NULL,
    problems TEXT NOT NULL DEFAULT '[]', -- JSON: what checkManifest dropped
    announced_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS vals (
    scope TEXT NOT NULL,             -- 'family' or an app's slug
    key TEXT NOT NULL,
    value TEXT NOT NULL,             -- JSON
    rev INTEGER NOT NULL,            -- the revision that set it
    PRIMARY KEY (scope, key)
  );
  CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    before TEXT,                     -- JSON; NULL: nothing was set
    after TEXT,                      -- JSON; NULL: back to built-in
    reverts INTEGER,                 -- the revision this one undid
    by TEXT
  );
  CREATE INDEX IF NOT EXISTS revisions_scope ON revisions (scope, id);
  CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,             -- random, made by the page: the preview link's ?draft=
    scope TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,             -- JSON, as checked
    updated_at TEXT NOT NULL
  );
`;

const parse = (text) => (text == null ? null : JSON.parse(text));

function toRevision(row) {
  return {
    id: row.id,
    at: row.at,
    scope: row.scope,
    key: row.key,
    before: parse(row.before),
    after: parse(row.after),
    reverts: row.reverts ?? null,
    by: row.by ?? null,
  };
}

export function openStore(file, now = () => new Date()) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;');
  db.exec(SCHEMA);
  // A random id per database: part of every ETag, so an app holding an ETag from an older database
  // (a new volume, a restored snapshot) never gets a 304 for different values.
  let instance = db.prepare("SELECT value FROM meta WHERE key = 'instance'").get()?.value;
  if (!instance) {
    instance = randomBytes(4).toString('hex');
    db.prepare("INSERT INTO meta (key, value) VALUES ('instance', ?)").run(instance);
  }

  const q = {
    apps: db.prepare('SELECT * FROM apps ORDER BY slug'),
    app: db.prepare('SELECT * FROM apps WHERE slug = ?'),
    putApp: db.prepare(
      `INSERT INTO apps (slug, manifest, version, problems, announced_at) VALUES (:slug, :manifest, :version, :problems, :at)
       ON CONFLICT (slug) DO UPDATE SET manifest = :manifest, version = :version, problems = :problems, announced_at = :at`,
    ),
    vals: db.prepare('SELECT scope, key, value, rev FROM vals ORDER BY scope, key'),
    scopeVals: db.prepare('SELECT key, value FROM vals WHERE scope = ?'),
    val: db.prepare('SELECT value, rev FROM vals WHERE scope = ? AND key = ?'),
    putVal: db.prepare('INSERT INTO vals (scope, key, value, rev) VALUES (?, ?, ?, ?) ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value, rev = excluded.rev'),
    dropVal: db.prepare('DELETE FROM vals WHERE scope = ? AND key = ?'),
    addRev: db.prepare('INSERT INTO revisions (at, scope, key, before, after, reverts, by) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    rev: db.prepare('SELECT * FROM revisions WHERE id = ?'),
    lastRev: db.prepare('SELECT MAX(id) AS id FROM revisions'),
    lastFor: db.prepare("SELECT MAX(id) AS id FROM revisions WHERE scope IN ('family', ?)"),
    history: db.prepare('SELECT * FROM revisions WHERE (:scope IS NULL OR scope = :scope) AND id < :before ORDER BY id DESC LIMIT :limit'),
    count: db.prepare('SELECT COUNT(*) AS n FROM revisions WHERE (:scope IS NULL OR scope = :scope)'),
    putDraft: db.prepare(
      'INSERT INTO drafts (id, scope, key, value, updated_at) VALUES (:id, :scope, :key, :value, :at) ON CONFLICT (id) DO UPDATE SET scope = excluded.scope, key = excluded.key, value = excluded.value, updated_at = excluded.updated_at',
    ),
    draft: db.prepare('SELECT * FROM drafts WHERE id = ?'),
    dropDraft: db.prepare('DELETE FROM drafts WHERE id = ?'),
    pruneDrafts: db.prepare('DELETE FROM drafts WHERE updated_at < ?'),
    forgetApp: db.prepare('DELETE FROM apps WHERE slug = ?'),
    dropScopeDrafts: db.prepare('DELETE FROM drafts WHERE scope = ?'),
  };

  const objectOf = (rows) => Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));

  return {
    instance,
    /** The connection itself, for a module with tables of its own (feedback.mjs). */
    db,
    apps: () =>
      q.apps.all().map((r) => ({ slug: r.slug, manifest: JSON.parse(r.manifest), version: r.version, problems: JSON.parse(r.problems), announcedAt: r.announced_at })),
    app(slug) {
      const r = q.app.get(slug);
      return r ? { slug: r.slug, manifest: JSON.parse(r.manifest), version: r.version, problems: JSON.parse(r.problems), announcedAt: r.announced_at } : null;
    },
    putApp(slug, manifest, problems) {
      q.putApp.run({ slug, manifest: JSON.stringify(manifest), version: manifest.version, problems: JSON.stringify(problems), at: now().toISOString() });
    },
    /** An app no longer known here: its manifest and its drafts go. Its revisions stay, as history. */
    forgetApp(slug) {
      db.exec('BEGIN IMMEDIATE');
      try {
        q.forgetApp.run(slug);
        q.dropScopeDrafts.run(slug);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    /** Every value set here, as { family: {…}, <slug>: {…} }, and the revision that set each. */
    values() {
      const values = {};
      const revs = {};
      for (const r of q.vals.all()) {
        (values[r.scope] ??= {})[r.key] = JSON.parse(r.value);
        (revs[r.scope] ??= {})[r.key] = r.rev;
      }
      return { values, revs };
    },
    scope: (scope) => objectOf(q.scopeVals.all(scope)),
    value(scope, key) {
      const r = q.val.get(scope, key);
      return r ? { value: JSON.parse(r.value), rev: r.rev } : null;
    },
    /** One change: the value (undefined: unset) and its revision, together or not at all. */
    change(scope, key, before, after, { reverts = null, by = null } = {}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const { lastInsertRowid } = q.addRev.run(now().toISOString(), scope, key, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), reverts, by);
        const id = Number(lastInsertRowid);
        if (after === undefined) q.dropVal.run(scope, key);
        else q.putVal.run(scope, key, JSON.stringify(after), id);
        db.exec('COMMIT');
        return toRevision(q.rev.get(id));
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    revision: (id) => {
      const r = q.rev.get(id);
      return r ? toRevision(r) : null;
    },
    lastRevision: () => q.lastRev.get().id ?? 0,
    /** The newest revision an app's values depend on: the family's or its own. */
    lastFor: (slug) => q.lastFor.get(slug).id ?? 0,
    history({ scope = null, before = Number.MAX_SAFE_INTEGER, limit = 100 } = {}) {
      return { items: q.history.all({ scope, before, limit }).map(toRevision), total: q.count.get({ scope }).n };
    },
    /** A draft, kept or replaced whole; drafts not touched since `before` (an ISO time) go. */
    putDraft(id, scope, key, value, before) {
      q.pruneDrafts.run(before);
      q.putDraft.run({ id, scope, key, value: JSON.stringify(value), at: now().toISOString() });
    },
    draft(id) {
      const r = q.draft.get(id);
      return r ? { id: r.id, scope: r.scope, key: r.key, value: JSON.parse(r.value), updatedAt: r.updated_at } : null;
    },
    dropDraft: (id) => q.dropDraft.run(id).changes > 0,
    ping: () => db.prepare('SELECT 1 AS ok').get().ok === 1,
    close: () => db.close(),
  };
}
