// Script errors from the apps' pages (plans/error-inbox.md in the workspace): the feedback widget every
// app relays as /_f.js catches them and posts a batch to the app's /_f with kind 'errors', which the
// forwarder relays unchanged to /v1/feedback; api.mjs hands that kind to this intake.
//
// Every error becomes an occurrence in a group. The group's fingerprint is the app, the message as
// scrubbed (`scrub`: no long numbers, e-mail addresses, keys or query strings) and the top frame from
// the app's own scripts, by file and function, never line: so "Room ABC123… not found" and a rebuild
// of the same code land in one group. A group has a status (new, seen, fixed, ignored, and regressed:
// a fixed group that came back from a version it wasn't seen in before the fix).
//
// What's kept per occurrence: the scrubbed message, the app's own frames (file without query, function,
// line, column; anyone else's as "extension" or "other origin"), the path through `cleanPath`, the
// app's version, a coarse browser, viewport, language, online or not, how long the page had been open.
// No IP, no user agent, no text from the page. Occurrences go after 30 days, a group 90 days after its
// last one (prune(), nightly); past 500 occurrences per app in a day the counts keep rising, the
// details stop.
//
// Error reports are on per app through a switch (`errors_switch`). Without a choice made there, the
// catalogue's `errors: true` says on; the rollout sets it app by app (Pitcher first, then the rest,
// Linea and Continuum with their privacy text; Fundus has `errors: false`). The script every app
// relays carries the hosts where they're on (`withHosts`), so the widget catches nothing elsewhere.

import { createHash } from 'node:crypto';
import { cleanPath } from './feedback.mjs';

const STATUSES = new Set(['new', 'seen', 'fixed', 'ignored', 'regressed']);
const TYPES = new Set(['error', 'rejection', 'chunk']);
const DAY = 24 * 3600_000;

export const ERROR_LIMITS = {
  /** Distinct errors in one batch (the widget sends one per page per ten minutes at most). */
  batch: 20,
  message: 300,
  frames: 8,
  fn: 80,
  field: 40,
  note: 2000,
  /** The occurrences a group's detail shows. */
  recent: 20,
  /** Batches per sender (the forwarder's hash) in ten minutes. */
  perClient: 3,
  /** Occurrences per app in a day before only the counts rise. */
  perAppDay: 500,
  /** New groups per app in a day: past it a new fingerprint is dropped (a message the scrubber can't tame). */
  newGroupsPerAppDay: 100,
  keepOccurrencesDays: 30,
  keepGroupsDays: 90,
};

// What one evening's Telegram message carries at most (Census quotes five groups an app and eight apps).
const DIGEST_LIMITS = { groupsPerApp: 20, apps: 40 };

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS error_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,              -- 'error', 'rejection' or 'chunk' (a script that didn't load)
    message TEXT NOT NULL,           -- scrubbed
    file TEXT,                       -- the top frame from the app's own scripts, without its build hash
    fn TEXT,
    count INTEGER NOT NULL,          -- every occurrence, past the daily cap too
    first_at TEXT NOT NULL,
    last_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    note TEXT,
    fixed_at TEXT,
    fixed_versions TEXT,             -- JSON: the versions it was seen in before it was marked fixed
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS error_groups_app ON error_groups (app, first_at);
  CREATE INDEX IF NOT EXISTS error_groups_last ON error_groups (last_at);
  CREATE TABLE IF NOT EXISTS error_occurrences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grp INTEGER NOT NULL,
    app TEXT NOT NULL,
    at TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1, -- the same error again on the same page, before the batch left
    version TEXT,
    context TEXT NOT NULL            -- JSON: frames, path, browser, viewport, lang, online, openFor
  );
  CREATE INDEX IF NOT EXISTS error_occurrences_grp ON error_occurrences (grp, at);
  CREATE INDEX IF NOT EXISTS error_occurrences_app ON error_occurrences (app, at);
  CREATE INDEX IF NOT EXISTS error_occurrences_at ON error_occurrences (at);
  CREATE TABLE IF NOT EXISTS error_ignores (
    app TEXT NOT NULL,               -- "Ignore messages like this": a new group with this message
    message TEXT NOT NULL,           -- from this app starts as ignored
    at TEXT NOT NULL,
    PRIMARY KEY (app, message)
  );
  CREATE TABLE IF NOT EXISTS errors_switch (
    app TEXT PRIMARY KEY,            -- the owner's choice for this app; none: the catalogue's default
    enabled INTEGER NOT NULL,
    at TEXT NOT NULL
  );
`;

const clip = (value, max) => (typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '');
const word = (value, max = ERROR_LIMITS.field) => clip(value, max).replace(/[\r\n\t]+/g, ' ');
const int = (value, max) => (Number.isInteger(value) && value >= 0 && value <= max ? value : null);

// A run of the characters a key is made of (cleanPath's rule: 16 or more). One shaped like a real
// identifier (addEventListener, getBoundingClientRect: words of three letters or more, no digit) is
// kept, so a message still names the property it failed on.
const RUN = /[\w~.%-]{16,}/g;
const IDENTIFIER = /^(?=.{16,48}$)(?:[a-z]{3,}|[A-Z][a-z]{2,})(?:[A-Z][a-z]{2,})+$/;

/**
 * A message as it's grouped and kept: one line, at most 300 characters, with a URL's query and hash,
 * e-mail addresses, anything that looks like a key or a long id, and numbers of five digits or more
 * turned into "…".
 */
export function scrub(value) {
  return clip(String(value ?? ''), 2000)
    .replace(/\s+/g, ' ')
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^\s?#'"`<>)]*)[?#][^\s'"`<>)]*/gi, '$1…')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '…')
    .replace(RUN, (run) => (IDENTIFIER.test(run) ? run : '…'))
    .replace(/\d{5,}/g, '…')
    .slice(0, ERROR_LIMITS.message);
}

/**
 * A script's path as a frame keeps it: own origin only, without query or hash. A script's own name
 * stays whole (index-BxY12abc.js); anything else, like a page's address for an inline script, goes
 * through cleanPath, so no key is kept.
 */
function framePath(value) {
  const file = clip(value, 1000);
  if (file === 'extension' || file === 'other origin') return file;
  if (!file.startsWith('/')) return null;
  const bare = file.split(/[?#]/)[0];
  const script = bare.match(/^(.*\/)([\w.-]{1,80}\.m?js)$/);
  return script ? cleanPath(script[1]).replace(/\/?$/, '/') + script[2] : cleanPath(bare);
}

/**
 * The file a group goes by: Vite's eight-character build hash dropped (index-BxY12abc.js → index.js),
 * so a rebuild doesn't split the group. A plain word in that place (some-longname.js) stays.
 */
export function stableFile(file) {
  return file.replace(/-([\w-]{8})(\.m?js)$/, (all, hash, ext) => (/[\dA-Z_]/.test(hash) ? ext : all));
}

function cleanFrame(frame) {
  if (!frame || typeof frame !== 'object') return null;
  const file = framePath(frame.file);
  if (!file) return null;
  if (file === 'extension' || file === 'other origin') return { file };
  const fn = word(frame.fn, ERROR_LIMITS.fn).replace(/[^\w$.<>[\] -]/g, '');
  return { file, ...(fn && { fn }), ...(int(frame.line, 1e7) != null && { line: frame.line }), ...(int(frame.col, 1e7) != null && { col: frame.col }) };
}

/**
 * The group key: app, scrubbed message, and the top own frame by file and function. A minified name of
 * three letters or fewer is left out: the next build renames it.
 */
export function fingerprint(app, message, top) {
  const fn = top?.fn && top.fn.length > 3 ? top.fn : '';
  const file = top ? stableFile(top.file) : '';
  return createHash('sha256').update([app, message, file, fn].join('\n')).digest('base64url').slice(0, 22);
}

/** A batch as it's stored, or the reason it isn't. */
export function cleanBatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'bad-body' };
  if (!Array.isArray(body.errors) || !body.errors.length) return { error: 'no-errors' };
  const context = {
    path: cleanPath(body.path),
    viewport: /^\d{2,5}×\d{2,5}$/.test(body.viewport ?? '') ? body.viewport : '',
    lang: word(body.lang),
    browser: word(body.browser),
    ...(typeof body.online === 'boolean' && { online: body.online }),
    ...(int(body.openFor, 365 * DAY) != null && { openFor: body.openFor }),
  };
  const version = word(body.version) || null;
  const errors = [];
  for (const raw of body.errors.slice(0, ERROR_LIMITS.batch)) {
    if (!raw || typeof raw !== 'object') continue;
    const message = scrub(raw.message);
    if (!message) continue;
    const frames = (Array.isArray(raw.frames) ? raw.frames : []).slice(0, ERROR_LIMITS.frames).map(cleanFrame).filter(Boolean);
    const top = frames.find((f) => f.file.startsWith('/')) ?? null;
    errors.push({
      type: TYPES.has(raw.type) ? raw.type : 'error',
      message,
      frames,
      top,
      count: Math.max(1, Math.min(int(raw.count, 1e6) ?? 1, 1e6)),
    });
  }
  if (!errors.length) return { error: 'no-errors' };
  return { context, version, errors };
}

// The facts an open group shows, from its occurrences (counts weighted by each occurrence's count).
function facts(rows) {
  const tally = (pick) => {
    const counts = new Map();
    for (const r of rows) {
      const key = pick(r);
      if (key) counts.set(key, (counts.get(key) ?? 0) + r.count);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 6);
  };
  const width = (r) => Number(/^(\d+)×/.exec(r.viewport ?? '')?.[1] ?? 0);
  const open = rows.flatMap((r) => (Number.isInteger(r.openFor) ? [r.openFor] : [])).sort((a, b) => a - b);
  const total = rows.reduce((n, r) => n + r.count, 0);
  return {
    total,
    pages: tally((r) => r.path),
    browsers: tally((r) => r.browser),
    screens: tally((r) => (!width(r) ? '' : width(r) < 760 ? 'phone' : width(r) < 1100 ? 'tablet' : 'desktop')),
    versions: tally((r) => r.version),
    online: rows.some((r) => typeof r.online === 'boolean') ? rows.reduce((n, r) => n + (r.online === false ? 0 : r.count), 0) : null,
    openFor: open.length ? open[Math.floor(open.length / 2)] : null,
  };
}

/** The message without the error's name, for matching it in a bug report's error lines. */
const core = (message) => message.replace(/^(?:Uncaught (?:\(in promise\) )?)?(?:Unhandled(?: rejection)?: )?(?:[A-Z]\w*(?:Error|Exception): )?/, '');

function toGroup(row) {
  return {
    id: row.id,
    app: row.app,
    type: row.type,
    message: row.message,
    file: row.file ?? null,
    fn: row.fn ?? null,
    count: row.count,
    firstAt: row.first_at,
    lastAt: row.last_at,
    status: row.status,
    note: row.note ?? '',
    fixedAt: row.fixed_at ?? null,
    regressedAt: row.regressed_at ?? null,
    updatedAt: row.updated_at,
  };
}

function toOccurrence(row) {
  return { id: row.id, at: row.at, count: row.count, version: row.version ?? null, ...JSON.parse(row.context) };
}

/**
 * @param {{
 *   apps?: () => string[],
 *   known?: (slug: string) => boolean,
 *   supported?: (slug: string) => boolean,
 *   byDefault?: (slug: string) => boolean,
 *   bugReports?: (slug: string) => { id: number, status: string, text: string, errors: string[] }[],
 *   now?: () => Date,
 *   log?: (line: string) => void,
 * }} [options]
 *   apps: the catalogue's slugs; known: a catalogue app; supported: carries the feedback script (the catalogue's `feedback`);
 *   byDefault: reports on without a choice made on the switch (the catalogue's `errors`);
 *   bugReports: an app's feedback items with the errors their reports carried, to match a group
 */
export function createErrors(db, { apps = () => [], known = () => true, supported = () => true, byDefault = () => false, bugReports = () => [], now = () => new Date(), log = console.log } = {}) {
  db.exec(SCHEMA);
  // Phase 3 added when a group came back (the deploy it came back after).
  if (!db.prepare('PRAGMA table_info(error_groups)').all().some((c) => c.name === 'regressed_at')) db.exec('ALTER TABLE error_groups ADD COLUMN regressed_at TEXT');
  const q = {
    group: db.prepare('SELECT * FROM error_groups WHERE fingerprint = ?'),
    get: db.prepare('SELECT * FROM error_groups WHERE id = ?'),
    addGroup: db.prepare(
      'INSERT INTO error_groups (app, fingerprint, type, message, file, fn, count, first_at, last_at, status, updated_at) VALUES (:app, :fingerprint, :type, :message, :file, :fn, :count, :at, :at, :status, :at)',
    ),
    hit: db.prepare(
      "UPDATE error_groups SET count = count + :count, last_at = :at, status = :status, updated_at = CASE WHEN status = :status THEN updated_at ELSE :at END, regressed_at = CASE WHEN :status = 'regressed' AND status != 'regressed' THEN :at ELSE regressed_at END WHERE id = :id",
    ),
    ignored: db.prepare('SELECT 1 AS yes FROM error_ignores WHERE app = ? AND message = ?'),
    addIgnore: db.prepare('INSERT INTO error_ignores (app, message, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    ignoreLike: db.prepare("UPDATE error_groups SET status = 'ignored', fixed_at = NULL, fixed_versions = NULL, updated_at = ? WHERE app = ? AND message = ? AND status != 'ignored'"),
    occurrences: db.prepare('SELECT at, count, version, context FROM error_occurrences WHERE grp = ? ORDER BY at'),
    series: db.prepare("SELECT grp, substr(at, 1, 13) AS hour, SUM(count) AS n FROM error_occurrences WHERE at > ? GROUP BY grp, hour"),
    appBetween: db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM error_occurrences WHERE app = ? AND at >= ? AND at < ?'),
    addOccurrence: db.prepare('INSERT INTO error_occurrences (grp, app, at, count, version, context) VALUES (?, ?, ?, ?, ?, ?)'),
    occurrencesSince: db.prepare('SELECT COUNT(*) AS n FROM error_occurrences WHERE app = ? AND at > ?'),
    groupsSince: db.prepare('SELECT COUNT(*) AS n FROM error_groups WHERE app = ? AND first_at > ?'),
    versions: db.prepare('SELECT DISTINCT version FROM error_occurrences WHERE grp = ? AND version IS NOT NULL'),
    all: db.prepare('SELECT * FROM error_groups ORDER BY last_at DESC LIMIT 2000'),
    recent: db.prepare('SELECT * FROM error_occurrences WHERE grp = ? ORDER BY at DESC, id DESC LIMIT ?'),
    update: db.prepare('UPDATE error_groups SET status = :status, note = :note, fixed_at = :fixedAt, fixed_versions = :fixedVersions, updated_at = :at WHERE id = :id'),
    counts: db.prepare('SELECT status, COUNT(*) AS n FROM error_groups GROUP BY status'),
    news: db.prepare("SELECT app, message, count, status, first_at, regressed_at FROM error_groups WHERE status IN ('new', 'regressed') AND (first_at >= ? OR regressed_at >= ?) ORDER BY app, count DESC"),
    switches: db.prepare('SELECT app, enabled FROM errors_switch'),
    setSwitch: db.prepare('INSERT INTO errors_switch (app, enabled, at) VALUES (?, ?, ?) ON CONFLICT (app) DO UPDATE SET enabled = excluded.enabled, at = excluded.at'),
    switchOf: db.prepare('SELECT enabled FROM errors_switch WHERE app = ?'),
    oldOccurrences: db.prepare('DELETE FROM error_occurrences WHERE at < ?'),
    oldGroups: db.prepare('SELECT id FROM error_groups WHERE last_at < ?'),
    dropGroup: db.prepare('DELETE FROM error_groups WHERE id = ?'),
    dropOccurrences: db.prepare('DELETE FROM error_occurrences WHERE grp = ?'),
  };
  // Senders in the last ten minutes, by the forwarder's hash: memory only, never stored.
  const recent = new Map();

  function tooMany(client) {
    if (!client) return false;
    const at = now().getTime();
    const times = (recent.get(client) ?? []).filter((t) => at - t < 10 * 60_000);
    if (times.length >= ERROR_LIMITS.perClient) return true;
    times.push(at);
    recent.set(client, times);
    if (recent.size > 5000) for (const [key, list] of recent) if (at - list.at(-1) > 10 * 60_000) recent.delete(key);
    return false;
  }

  function isOn(slug) {
    if (!supported(slug)) return false;
    const row = q.switchOf.get(slug);
    return row ? row.enabled === 1 : byDefault(slug);
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    /** A batch from an app's forwarder: `client` is its hash of the sender, for the rate limit. */
    intake(slug, body, { client = '' } = {}) {
      if (!known(slug)) return { ok: false, status: 404, error: 'unknown-app' };
      if (!isOn(slug)) return { ok: false, status: 403, error: 'off' };
      const batch = cleanBatch(body);
      if (batch.error) return { ok: false, status: 400, error: batch.error };
      if (tooMany(clip(client, 64))) return { ok: false, status: 429, error: 'slow-down' };
      const at = now().toISOString();
      const day = new Date(now().getTime() - DAY).toISOString();
      let kept = 0;
      let dropped = 0;
      transaction(() => {
        let room = ERROR_LIMITS.perAppDay - q.occurrencesSince.get(slug, day).n;
        let newGroups = ERROR_LIMITS.newGroupsPerAppDay - q.groupsSince.get(slug, day).n;
        for (const error of batch.errors) {
          const key = fingerprint(slug, error.message, error.top);
          let group = q.group.get(key);
          if (!group) {
            if (newGroups <= 0) {
              dropped++;
              continue;
            }
            newGroups--;
            const file = error.top ? stableFile(error.top.file) : null;
            const fn = error.top?.fn && error.top.fn.length > 3 ? error.top.fn : null;
            const status = q.ignored.get(slug, error.message) ? 'ignored' : 'new';
            const { lastInsertRowid } = q.addGroup.run({ app: slug, fingerprint: key, type: error.type, message: error.message, file, fn, count: error.count, at, status });
            group = { id: Number(lastInsertRowid), status, fresh: true };
          } else {
            q.hit.run({ id: group.id, count: error.count, at, status: comesBack(group, batch.version) ? 'regressed' : group.status });
          }
          // An ignored group stays quiet: its count rises, its details aren't kept.
          if (group.status === 'ignored' || room <= 0) continue;
          room--;
          kept++;
          const { context } = batch;
          q.addOccurrence.run(group.id, slug, at, error.count, batch.version, JSON.stringify({ message: error.message, frames: error.frames, ...context }));
        }
      });
      if (dropped) log(`errors: ${dropped} new groups from ${slug} dropped (over ${ERROR_LIMITS.newGroupsPerAppDay} today)`);
      return { ok: true, kept };
    },

    /**
     * Every group, last seen first, each with its last occurrences and its errors per hour over the
     * 30 days kept (`hours`: [ISO hour, count], UTC), which the page bins into days and charts.
     */
    list({ recent: n = ERROR_LIMITS.recent } = {}) {
      const hours = new Map();
      for (const r of q.series.all(new Date(now().getTime() - ERROR_LIMITS.keepOccurrencesDays * DAY).toISOString())) {
        (hours.get(r.grp) ?? hours.set(r.grp, []).get(r.grp)).push([`${r.hour}:00:00.000Z`, r.n]);
      }
      return q.all.all().map((row) => ({ ...toGroup(row), hours: (hours.get(row.id) ?? []).sort((a, b) => (a[0] < b[0] ? -1 : 1)), occurrences: q.recent.all(row.id, n).map(toOccurrence) }));
    },

    /**
     * One group opened: every occurrence's time and count (the day chart), the facts, and a bug report
     * whose errors match it.
     */
    detail(id) {
      const row = q.get.get(id);
      if (!row) return null;
      const rows = q.occurrences.all(id).map((r) => ({ at: r.at, count: r.count, version: r.version, ...JSON.parse(r.context) }));
      const needle = core(row.message).slice(0, 80).toLowerCase();
      const bug = needle.length >= 8 ? bugReports(row.app).find((item) => item.errors.some((line) => scrub(line).toLowerCase().includes(needle))) : undefined;
      return {
        ...toGroup(row),
        times: rows.map((r) => [r.at, r.count]),
        facts: facts(rows),
        occurrences: rows.slice(-ERROR_LIMITS.recent).reverse(),
        bug: bug ? { id: bug.id, status: bug.status, text: bug.text.split('\n').find((l) => l.trim())?.slice(0, 160) ?? '' } : null,
      };
    },

    /** Errors on an app's pages the day before each deploy, and from it to the app's next one (or now). */
    aroundDeploys(deploys) {
      return deploys.map((d) => {
        // The app's next deploy, or no end for its latest (every ISO time sorts below '9').
        const next = deploys.filter((o) => o.app === d.app && o.at > d.at).reduce((a, o) => (!a || o.at < a ? o.at : a), null) ?? '9';
        const dayBefore = new Date(new Date(d.at).getTime() - DAY).toISOString();
        return { ...d, before: q.appBetween.get(d.app, dayBefore, d.at).n, since: q.appBetween.get(d.app, d.at, next).n };
      });
    },

    /** "Ignore messages like this": this group, every group from the app with its message, and the next ones. */
    ignoreLike(id) {
      const row = q.get.get(id);
      if (!row) return { ok: false, status: 404, error: 'not-found' };
      const at = now().toISOString();
      const n = transaction(() => {
        q.addIgnore.run(row.app, row.message, at);
        return Number(q.ignoreLike.run(at, row.app, row.message).changes);
      });
      log(`errors: messages like group ${id} from ${row.app} ignored (${n} groups)`);
      return { ok: true, groups: n };
    },

    /** One group as the list has it, without occurrences; null when it's gone. */
    group(id) {
      const row = q.get.get(id);
      return row ? toGroup(row) : null;
    },

    counts() {
      const counts = { new: 0, seen: 0, fixed: 0, ignored: 0, regressed: 0 };
      for (const r of q.counts.all()) counts[r.status] = r.n;
      return counts;
    },

    /**
     * The day's news for the Telegram message (server/alerts.mjs): every group that became new or
     * came back since `since` (ISO), by app, the loudest first. A group the owner has since set to
     * Seen, Fixed or Ignored stays out, so what you have dealt with doesn't come back in the evening.
     */
    digest(since) {
      const byApp = new Map();
      for (const row of q.news.all(since, since)) {
        const at = row.status === 'regressed' ? (row.regressed_at ?? row.first_at) : row.first_at;
        if (at < since) continue;
        let groups = byApp.get(row.app);
        if (!groups) byApp.set(row.app, (groups = []));
        if (groups.length < DIGEST_LIMITS.groupsPerApp) groups.push({ status: row.status, message: row.message, count: row.count, at });
      }
      return [...byApp].slice(0, DIGEST_LIMITS.apps).map(([site, groups]) => ({ site, groups }));
    },

    /** Status or note of a group. Fixed remembers the versions it was seen in, so an old tab doesn't reopen it. */
    update(id, change) {
      const row = q.get.get(id);
      if (!row) return { ok: false, status: 404, error: 'not-found' };
      if (!change || typeof change !== 'object') return { ok: false, status: 400, error: 'bad-body' };
      const status = change.status === undefined ? row.status : change.status;
      // Regressed is the inbox's own word for a group that came back; the owner sets the others.
      if (!STATUSES.has(status) || (status === 'regressed' && row.status !== 'regressed')) return { ok: false, status: 400, error: 'bad-value' };
      const note = change.note === undefined ? row.note : typeof change.note === 'string' ? clip(change.note, ERROR_LIMITS.note) || null : null;
      const at = now().toISOString();
      const fixing = status === 'fixed' && row.status !== 'fixed';
      const fixedAt = status === 'fixed' ? (fixing ? at : row.fixed_at) : null;
      const fixedVersions = status === 'fixed' ? (fixing ? JSON.stringify(q.versions.all(id).map((r) => r.version)) : row.fixed_versions) : null;
      q.update.run({ id, status, note, fixedAt, fixedVersions, at });
      return { ok: true };
    },

    /** The apps with the feedback script where error reports are on. */
    on: () => apps().filter(isOn),

    isOn,

    /** Error reports on or off in an app with the feedback script. */
    setOn(slug, on) {
      if (!supported(slug)) return { ok: false, status: 404, error: 'unsupported' };
      q.setSwitch.run(slug, on ? 1 : 0, now().toISOString());
      log(`errors: reports ${on ? 'on' : 'off'} in ${slug}`);
      return { ok: true };
    },

    /** Occurrences after 30 days, groups 90 days after their last one. */
    prune() {
      const t = now().getTime();
      return transaction(() => {
        const occurrences = Number(q.oldOccurrences.run(new Date(t - ERROR_LIMITS.keepOccurrencesDays * DAY).toISOString()).changes);
        let groups = 0;
        for (const { id } of q.oldGroups.all(new Date(t - ERROR_LIMITS.keepGroupsDays * DAY).toISOString())) {
          q.dropOccurrences.run(id);
          groups += Number(q.dropGroup.run(id).changes);
        }
        return { occurrences, groups };
      });
    },
  };

  // A fixed group comes back as regressed, unless the occurrence is from a version it was already seen
  // in before the fix (a tab left open from before the deploy). Without a version, it comes back.
  function comesBack(group, version) {
    if (group.status !== 'fixed') return false;
    if (!version) return true;
    const before = JSON.parse(group.fixed_versions ?? '[]');
    return !before.includes(version);
  }
}
