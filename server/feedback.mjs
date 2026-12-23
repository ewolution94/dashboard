// Feedback from the apps' visitors (plans/feedback.md in the workspace): a bug or an idea sent from the
// button in an app's settings, relayed by the app's server (`/_f`, `X-Site`), triaged on the Feedback
// page. Every report is one row; merging one into another sets its `parent`, so an item is a top-level
// row and the reports merged into it, and its status, note and kind live on the top-level row.
//
// What's kept: the text, an optional way to reach the sender, and the page's context (app, path,
// viewport, language, theme, a coarse browser name, the last few script errors). No IP, no user agent:
// the forwarder turns the IP into a salted hash for the rate limit, which lives in memory only.
// Closed items go 180 days after they were closed (prune(), nightly).
//
// The button shows in every app that has it (the catalogue's `feedback: true`) unless the owner
// switched it off there (`feedback_off`). The script every app relays carries the hosts where it's off
// (`withHosts`), so the button stays away without a change to any app, and a report from such an app is
// refused.

import { createHash } from 'node:crypto';

const KINDS = new Set(['bug', 'idea']);
const STATUSES = new Set(['new', 'planned', 'done', 'wont']);
const CLOSED = new Set(['done', 'wont']);
const KEEP_CLOSED_DAYS = 180;

export const LIMITS = {
  text: 4000,
  contact: 200,
  note: 2000,
  path: 200,
  field: 40,
  errors: 5,
  error: 300,
  /** Reports per sender (the forwarder's hash) in ten minutes, per app in a day, and in all in a day. */
  perClient: 5,
  perApp: 200,
  perDay: 1000,
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    app TEXT NOT NULL,
    kind TEXT NOT NULL,              -- 'bug' or 'idea'
    text TEXT NOT NULL,
    contact TEXT,                    -- optional, as typed
    context TEXT NOT NULL,           -- JSON: path, viewport, lang, theme, browser, errors
    status TEXT NOT NULL DEFAULT 'new',
    note TEXT,                       -- the owner's: a plan, a commit, why not
    parent INTEGER,                  -- merged into this item
    updated_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS feedback_parent ON feedback (parent);
  CREATE INDEX IF NOT EXISTS feedback_at ON feedback (at);
  CREATE TABLE IF NOT EXISTS feedback_off (
    app TEXT PRIMARY KEY,            -- the button is switched off in this app
    at TEXT NOT NULL
  );
`;

/** The placeholders in the built widget (widget/feedback.ts) that `withHosts` fills with hosts. */
export const OFF_TOKEN = '__EWO_FEEDBACK_OFF__';
export const ERRORS_TOKEN = '__EWO_ERRORS_ON__';
export const NOTICES_TOKEN = '__EWO_NOTICES__';
export const COFFEE_TOKEN = '__EWO_COFFEE__';
export const TEXTS_TOKEN = '__EWO_TEXTS__';
const literal = (token) => new RegExp(`(["'\`])${token}\\1`, 'g');
const OFF_LITERAL = literal(OFF_TOKEN);
const ERRORS_LITERAL = literal(ERRORS_TOKEN);
const NOTICES_LITERAL = literal(NOTICES_TOKEN);
const COFFEE_LITERAL = literal(COFFEE_TOKEN);
const TEXTS_LITERAL = literal(TEXTS_TOKEN);

/**
 * The widget as every app relays it: the built script with the hosts written in where the button is
 * off (the widget doesn't define itself there), where error reports are on (server/errors.mjs; the
 * widget catches errors only there), where update notices show, with the live one
 * (server/notices.mjs), where the coffee row shows, with its link (server/coffee.mjs), and the owner's
 * own words for the two rows (server/texts.mjs), and an ETag that changes with them.
 * @param {Buffer} built dist/widget/feedback.js
 * @param {{ off?: string[], errorsOn?: string[], notices?: Record<string, object | null>, coffee?: { url: string, hosts: string[] } | null, texts?: Record<string, Record<string, string>> }} hosts
 */
export function withHosts(built, { off = [], errorsOn = [], notices = {}, coffee = null, texts = {} } = {}) {
  const list = (hosts) => () => JSON.stringify([...hosts].sort());
  const body = Buffer.from(built.toString('utf8').replace(OFF_LITERAL, list(off)).replace(ERRORS_LITERAL, list(errorsOn)).replace(NOTICES_LITERAL, () => `(${JSON.stringify(notices)})`).replace(COFFEE_LITERAL, () => `(${JSON.stringify(coffee)})`).replace(TEXTS_LITERAL, () => `(${JSON.stringify(texts)})`));
  return { body, etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 16)}"` };
}

/** What's kept by slug, by the app's host instead. */
export const byHost = (bySlug, host) => Object.fromEntries(Object.entries(bySlug).flatMap(([slug, value]) => [host(slug)].flat().map((h) => [h, value])));

const clip = (value, max) => (typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '');
// One line, for the context's short fields.
const word = (value) => clip(value, LIMITS.field).replace(/[\r\n\t]+/g, ' ');

/**
 * A path as the page sent it, without its query or hash, and with anything that looks like a key
 * (any segment of 16 or more such characters: Linea's edit links, Continuum's invites, whether or
 * not the key happens to hold a digit) replaced, so no capability is kept; a long plain word goes too.
 */
export function cleanPath(value) {
  const path = clip(value, 1000).split(/[?#]/)[0];
  if (!path.startsWith('/')) return '/';
  return path
    .split('/')
    .map((part) => (part.length >= 16 && /^[\w~.%-]+$/.test(part) ? '…' : part))
    .join('/')
    .slice(0, LIMITS.path);
}

/** The report as it's stored, or the reason it isn't. */
export function cleanReport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'bad-body' };
  const kind = KINDS.has(body.kind) ? body.kind : null;
  if (!kind) return { error: 'bad-kind' };
  const text = clip(body.text, LIMITS.text);
  if (text.length < 3) return { error: 'too-short' };
  const errors = Array.isArray(body.errors) ? body.errors.slice(-LIMITS.errors).map((e) => clip(e, LIMITS.error)).filter(Boolean) : [];
  return {
    kind,
    text,
    contact: clip(body.contact, LIMITS.contact) || null,
    context: {
      path: cleanPath(body.path),
      viewport: /^\d{2,5}×\d{2,5}$/.test(body.viewport ?? '') ? body.viewport : '',
      lang: word(body.lang),
      theme: word(body.theme),
      browser: word(body.browser),
      ...(errors.length && { errors }),
    },
  };
}

function toReport(row) {
  return {
    id: row.id,
    at: row.at,
    app: row.app,
    kind: row.kind,
    text: row.text,
    contact: row.contact ?? null,
    context: JSON.parse(row.context),
  };
}

/**
 * @param {{ known?: (slug: string) => boolean, supported?: (slug: string) => boolean, onReport?: (slug: string, report: { id: number, kind: string, text: string, contact: string | null }) => void, now?: () => Date, log?: (line: string) => void }} [options]
 *   onReport: told of each stored report, for the Telegram message (server/alerts.mjs)
 *   known: may relay reports (the catalogue's apps); supported: has the button (the catalogue's `feedback`)
 */
export function createFeedback(db, { known = () => true, supported = () => true, onReport = () => {}, now = () => new Date(), log = console.log } = {}) {
  db.exec(SCHEMA);
  const q = {
    add: db.prepare('INSERT INTO feedback (at, app, kind, text, contact, context, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    all: db.prepare('SELECT * FROM feedback ORDER BY id DESC LIMIT 5000'),
    get: db.prepare('SELECT * FROM feedback WHERE id = ?'),
    since: db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE at > ?'),
    sinceFor: db.prepare('SELECT COUNT(*) AS n FROM feedback WHERE at > ? AND app = ?'),
    update: db.prepare('UPDATE feedback SET kind = :kind, status = :status, note = :note, updated_at = :at, closed_at = :closed WHERE id = :id'),
    reparent: db.prepare('UPDATE feedback SET parent = :into, updated_at = :at WHERE id = :id OR parent = :id'),
    split: db.prepare("UPDATE feedback SET parent = NULL, status = 'new', note = NULL, closed_at = NULL, updated_at = ? WHERE id = ?"),
    remove: db.prepare('DELETE FROM feedback WHERE id = :id OR parent = :id'),
    counts: db.prepare("SELECT status, COUNT(*) AS n FROM feedback WHERE parent IS NULL GROUP BY status"),
    expired: db.prepare("SELECT id FROM feedback WHERE parent IS NULL AND closed_at IS NOT NULL AND closed_at < ?"),
    off: db.prepare('SELECT app FROM feedback_off ORDER BY app'),
    isOff: db.prepare('SELECT 1 AS off FROM feedback_off WHERE app = ?'),
    turnOff: db.prepare('INSERT INTO feedback_off (app, at) VALUES (?, ?) ON CONFLICT (app) DO NOTHING'),
    turnOn: db.prepare('DELETE FROM feedback_off WHERE app = ?'),
  };
  // Senders in the last ten minutes, by the forwarder's hash: memory only, never stored.
  const recent = new Map();

  function tooMany(slug, client) {
    const at = now().getTime();
    if (client) {
      const times = (recent.get(client) ?? []).filter((t) => at - t < 10 * 60_000);
      if (times.length >= LIMITS.perClient) return true;
      times.push(at);
      recent.set(client, times);
      if (recent.size > 5000) for (const [key, list] of recent) if (at - list.at(-1) > 10 * 60_000) recent.delete(key);
    }
    const day = new Date(at - 24 * 3600_000).toISOString();
    return q.since.get(day).n >= LIMITS.perDay || q.sinceFor.get(day, slug).n >= LIMITS.perApp;
  }

  function item(id) {
    const row = q.get.get(id);
    return row ?? null;
  }

  return {
    /** A report from an app's forwarder: `client` is its hash of the sender, for the rate limit. */
    intake(slug, body, { client = '' } = {}) {
      if (!known(slug)) return { ok: false, status: 404, error: 'unknown-app' };
      // Switched off there: a page opened before that still has the button, and its report goes nowhere.
      if (q.isOff.get(slug)) return { ok: false, status: 403, error: 'off' };
      // The hidden field a person never fills: a bot's report is dropped, and told it went through.
      if (body && typeof body === 'object' && clip(body.website, 200)) return { ok: true, id: null };
      const report = cleanReport(body);
      if (report.error) return { ok: false, status: 400, error: report.error };
      if (tooMany(slug, clip(client, 64))) return { ok: false, status: 429, error: 'slow-down' };
      const at = now().toISOString();
      const { lastInsertRowid } = q.add.run(at, slug, report.kind, report.text, report.contact, JSON.stringify(report.context), at);
      const id = Number(lastInsertRowid);
      log(`feedback: ${report.kind} #${id} from ${slug}`);
      try {
        onReport(slug, { id, kind: report.kind, text: report.text, contact: report.contact });
      } catch (error) {
        log(`feedback: the message for #${id} failed (${error.message})`);
      }
      return { ok: true, id };
    },

    /** Every item, newest first, each with its reports (its own first, then the merged ones by time). */
    list() {
      const rows = q.all.all();
      const children = new Map();
      for (const row of rows) if (row.parent != null) (children.get(row.parent) ?? children.set(row.parent, []).get(row.parent)).push(row);
      return rows
        .filter((row) => row.parent == null)
        .map((row) => {
          const merged = (children.get(row.id) ?? []).sort((a, b) => a.id - b.id);
          const reports = [row, ...merged].map(toReport);
          const last = reports.reduce((a, r) => (r.at > a ? r.at : a), row.at);
          return {
            id: row.id,
            app: row.app,
            kind: row.kind,
            status: row.status,
            note: row.note ?? '',
            at: row.at,
            last,
            updatedAt: row.updated_at,
            closedAt: row.closed_at ?? null,
            apps: [...new Set(reports.map((r) => r.app))],
            reports,
          };
        });
    },

    counts() {
      const counts = { new: 0, planned: 0, done: 0, wont: 0 };
      for (const r of q.counts.all()) counts[r.status] = r.n;
      return counts;
    },

    /** Status, kind or note of an item (a top-level row). */
    update(id, change) {
      const row = item(id);
      if (!row || row.parent != null) return { ok: false, status: 404, error: 'not-found' };
      if (!change || typeof change !== 'object') return { ok: false, status: 400, error: 'bad-body' };
      const status = change.status === undefined ? row.status : change.status;
      const kind = change.kind === undefined ? row.kind : change.kind;
      if (!STATUSES.has(status) || !KINDS.has(kind)) return { ok: false, status: 400, error: 'bad-value' };
      const note = change.note === undefined ? row.note : typeof change.note === 'string' ? clip(change.note, LIMITS.note) || null : null;
      const at = now().toISOString();
      const closed = CLOSED.has(status) ? (CLOSED.has(row.status) ? row.closed_at : at) : null;
      q.update.run({ id, kind, status, note, at, closed });
      return { ok: true };
    },

    /** One item into another: its reports (and any merged into it) become the other's. */
    merge(id, into) {
      const from = item(id);
      const to = item(into);
      if (!from || !to || from.parent != null || to.parent != null) return { ok: false, status: 404, error: 'not-found' };
      if (id === into) return { ok: false, status: 400, error: 'same-item' };
      db.exec('BEGIN IMMEDIATE');
      try {
        q.reparent.run({ id, into, at: now().toISOString() });
        // The item it went into is touched, so it shows as updated.
        q.update.run({ id: into, kind: to.kind, status: to.status, note: to.note, at: now().toISOString(), closed: to.closed_at });
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { ok: true };
    },

    /** A merged report back out as an item of its own, new again. */
    split(id) {
      const row = item(id);
      if (!row || row.parent == null) return { ok: false, status: 404, error: 'not-found' };
      q.split.run(now().toISOString(), id);
      return { ok: true };
    },

    /** An item and everything merged into it, gone (spam, a test). */
    remove(id) {
      const row = item(id);
      if (!row || row.parent != null) return { ok: false, status: 404, error: 'not-found' };
      q.remove.run({ id });
      return { ok: true };
    },

    /** The apps where the owner switched the button off. */
    off: () => q.off.all().map((r) => r.app),

    /** Shows or hides the button in an app that has it; default shown. */
    setShown(slug, show) {
      if (!supported(slug)) return { ok: false, status: 404, error: 'unsupported' };
      if (show) q.turnOn.run(slug);
      else q.turnOff.run(slug, now().toISOString());
      log(`feedback: the button ${show ? 'shown' : 'hidden'} in ${slug}`);
      return { ok: true };
    },

    /** Closed items, 180 days after they were closed. */
    prune() {
      const before = new Date(now().getTime() - KEEP_CLOSED_DAYS * 24 * 3600_000).toISOString();
      let n = 0;
      for (const { id } of q.expired.all(before)) n += Number(q.remove.run({ id }).changes);
      return n;
    },
  };
}

/** An app's feedback items with the errors their reports carried, for an error group to find its bug report. */
export function bugReports(feedback, slug) {
  return feedback
    .list()
    .filter((item) => item.apps.includes(slug) && item.kind === 'bug')
    .map((item) => ({ id: item.id, status: item.status, text: item.reports[0].text, errors: item.reports.flatMap((r) => r.context.errors ?? []) }));
}
