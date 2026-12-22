// Update notices (plans/update-notices.md in the workspace): a banner or a dialog an app shows once,
// after an update worth telling its visitors about. The owner writes one on the What's new page;
// saying nothing is the default, so most updates never get one.
//
// Dashboard only keeps the words. The script every app relays (/_f.js) carries the live notice of each
// app that takes them (the catalogue's `notices: true`), under the app's host, and widget/notice.ts
// decides on the device whether to show it: once, and only to someone who used the app before the
// notice went out. Nothing comes back, so there is no count of who saw it.
//
// An app has one live notice at most: the newest that wasn't ended, for 30 days. A visitor who missed
// two updates sees the last one.

export const LIMITS = { title: 60, body: 240, href: 200 };
export const LIVE_DAYS = 30;
const STYLES = new Set(['banner', 'dialog']);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL,
    at TEXT NOT NULL,                -- when it went out: the device compares this with its first visit
    style TEXT NOT NULL,             -- 'banner' or 'dialog'
    words TEXT NOT NULL,             -- JSON: { title: { en, de? }, body: { en, de? }, href? }
    ended_at TEXT                    -- taken back by the owner, or replaced by a newer one
  );
  CREATE INDEX IF NOT EXISTS notices_app ON notices (app, id);
`;

const line = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** `{ en, de? }`, or null when the English is missing or either is too long. German falls back to English. */
function pair(value, max) {
  const en = line(value?.en);
  const de = line(value?.de);
  if (!en || en.length > max || de.length > max) return null;
  return { en, ...(de && { de }) };
}

/** A path in the app itself ("/stats"), never another site. */
function ownPath(value) {
  const href = line(value);
  if (!href) return '';
  if (href.length > LIMITS.href || !/^\/(?![/\\])[^\s\\]*$/.test(href)) return null;
  return href;
}

/** The notice as it's stored, or the reason it isn't. */
export function cleanNotice(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'bad-body' };
  if (!STYLES.has(body.style)) return { error: 'bad-style' };
  const title = pair(body.title, LIMITS.title);
  if (!title) return { error: 'bad-title' };
  const text = pair(body.body, LIMITS.body);
  if (!text) return { error: 'bad-text' };
  const href = ownPath(body.href);
  if (href === null) return { error: 'bad-link' };
  return { style: body.style, title, body: text, ...(href && { href }) };
}

/**
 * @param {{ apps?: () => string[], now?: () => Date, log?: (line: string) => void }} [options]
 *   apps: the slugs that take notices
 */
export function createNotices(db, { apps = () => [], now = () => new Date(), log = console.log } = {}) {
  db.exec(SCHEMA);
  const q = {
    all: db.prepare('SELECT * FROM notices ORDER BY id DESC LIMIT 500'),
    get: db.prepare('SELECT * FROM notices WHERE id = ?'),
    newest: db.prepare('SELECT * FROM notices WHERE app = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1'),
    add: db.prepare('INSERT INTO notices (app, at, style, words) VALUES (?, ?, ?, ?)'),
    edit: db.prepare('UPDATE notices SET style = ?, words = ? WHERE id = ?'),
    end: db.prepare('UPDATE notices SET ended_at = ? WHERE id = ? AND ended_at IS NULL'),
    endApp: db.prepare('UPDATE notices SET ended_at = ? WHERE app = ? AND ended_at IS NULL'),
    remove: db.prepare('DELETE FROM notices WHERE id = ?'),
  };

  const until = (row) => new Date(Date.parse(row.at) + LIVE_DAYS * 24 * 3600_000);
  const isLive = (row) => !!row && !row.ended_at && until(row) > now();
  const toNotice = (row) => ({ id: row.id, app: row.app, at: row.at, style: row.style, ...JSON.parse(row.words), live: isLive(row), endedAt: row.ended_at ?? (isLive(row) ? null : until(row).toISOString()) });
  const words = ({ title, body, href }) => JSON.stringify({ title, body, ...(href && { href }) });
  const missing = { ok: false, status: 404, error: 'not-found' };

  return {
    apps,

    /** Every notice, newest first, the live ones marked. */
    list: () => q.all.all().map(toNotice),

    /** Sends one out: from now on it's the app's live notice, and the one before it has ended. */
    add(slug, body) {
      if (!apps().includes(slug)) return { ok: false, status: 404, error: 'unsupported' };
      const notice = cleanNotice(body);
      if (notice.error) return { ok: false, status: 400, error: notice.error };
      const at = now().toISOString();
      q.endApp.run(at, slug);
      const { lastInsertRowid } = q.add.run(slug, at, notice.style, words(notice));
      log(`notices: ${notice.style} #${lastInsertRowid} out in ${slug}`);
      return { ok: true, notice: toNotice(q.get.get(lastInsertRowid)) };
    },

    /** Rewords a live one. Its time stays, so nobody who has seen it sees it again. */
    edit(id, body) {
      const row = q.get.get(id);
      if (!row) return missing;
      if (!isLive(row)) return { ok: false, status: 409, error: 'over' };
      const notice = cleanNotice(body);
      if (notice.error) return { ok: false, status: 400, error: notice.error };
      q.edit.run(notice.style, words(notice), id);
      return { ok: true, notice: toNotice(q.get.get(id)) };
    },

    /** Takes it back: whoever hasn't opened the app since won't see it. */
    end(id) {
      if (!q.get.get(id)) return missing;
      q.end.run(now().toISOString(), id);
      return { ok: true, notice: toNotice(q.get.get(id)) };
    },

    remove(id) {
      return q.remove.run(id).changes ? { ok: true } : missing;
    },

    /**
     * What the script carries: the live notice by slug, null for an app that takes them and has none
     * (its pages still note a first visit, so the next notice knows who was there before).
     */
    live() {
      return Object.fromEntries(
        apps().map((slug) => {
          const row = q.newest.get(slug);
          return [slug, isLive(row) ? { at: Date.parse(row.at), style: row.style, ...JSON.parse(row.words) } : null];
        }),
      );
    },
  };
}
