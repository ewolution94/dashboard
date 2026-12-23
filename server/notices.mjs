// Update notices (plans/update-notices.md in the workspace): a banner or a dialog an app shows once,
// after an update worth telling its visitors about. The owner writes one on the What's new page;
// saying nothing is the default, so most updates never get one.
//
// Dashboard only keeps the words. The script every app relays (/_f.js) carries the live notice of each
// app that takes them (the catalogue's `notices`: true, or "start" for a game), under the app's host, and widget/notice.ts
// decides on the device whether to show it: once, and only to someone who used the app before the
// notice went out. Nothing comes back, so there is no count of who saw it.
//
// The words come ready with the app: its manifest (ewo.config.json) may carry `notices`, one draft per
// release note, `{ note, title: { en, de }, body: { en?, de }, href? }`, written with the commit. It's
// announced with the settings when a version starts, so a draft is here when its release is live, and
// Tell visitors on that note opens the form filled in. Nothing goes out by itself.
//
// An app has one live notice at most: the newest that wasn't ended, for 30 days. A visitor who missed
// two updates sees the last one, so several release notes go out together: a notice carries either one
// text (`body`) or a short list of `lines`, each in English and maybe German, one per note.

export const LIMITS = { title: 60, body: 240, href: 200, line: 240, lines: 6 };
export const LIVE_DAYS = 30;
/** Drafts kept per app, and the longest release note one can name. */
export const DRAFTS = { max: 20, note: 300 };
const STYLES = new Set(['banner', 'dialog']);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app TEXT NOT NULL,
    at TEXT NOT NULL,                -- when it went out: the device compares this with its first visit
    style TEXT NOT NULL,             -- 'banner' or 'dialog'
    words TEXT NOT NULL,             -- JSON: { title: { en, de? }, body: { en, de? } or lines: [{ en, de? }], href? }
    ended_at TEXT                    -- taken back by the owner, or replaced by a newer one
  );
  CREATE INDEX IF NOT EXISTS notices_app ON notices (app, id);
  CREATE TABLE IF NOT EXISTS notice_drafts (
    app TEXT PRIMARY KEY,
    drafts TEXT NOT NULL             -- JSON: what the running version announced, newest first
  );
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
  const href = ownPath(body.href);
  if (href === null) return { error: 'bad-link' };
  // A list of one is the single text it always was.
  if (Array.isArray(body.lines) && body.lines.length === 1 && !body.body) return cleanNotice({ ...body, lines: undefined, body: body.lines[0] });
  if (body.lines !== undefined) {
    if (body.body !== undefined || !Array.isArray(body.lines) || body.lines.length < 2 || body.lines.length > LIMITS.lines) return { error: 'bad-lines' };
    const lines = body.lines.map((l) => pair(l, LIMITS.line));
    if (lines.includes(null)) return { error: 'bad-lines' };
    return { style: body.style, title, lines, ...(href && { href }) };
  }
  const text = pair(body.body, LIMITS.body);
  if (!text) return { error: 'bad-text' };
  return { style: body.style, title, body: text, ...(href && { href }) };
}

/** The drafts of a manifest that can be used, newest first; the note's own sentence is the English text unless it says otherwise. */
export function cleanDrafts(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, DRAFTS.max)
    .map((draft) => {
      const note = line(draft?.note);
      if (!note || note.length > DRAFTS.note) return null;
      const { error, style: _, ...words } = cleanNotice({ style: 'banner', title: draft.title, body: { ...draft.body, en: draft.body?.en || note }, href: draft.href });
      return error ? null : { note, ...words };
    })
    .filter(Boolean);
}

/**
 * @param {{ apps?: () => string[], start?: (slug: string) => boolean, now?: () => Date, log?: (line: string) => void }} [options]
 *   apps: the slugs that take notices; start: whether one shows them on its start page only (a game)
 */
export function createNotices(db, { apps = () => [], start = () => false, now = () => new Date(), log = console.log } = {}) {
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
    drafts: db.prepare('SELECT app, drafts FROM notice_drafts'),
    putDrafts: db.prepare('INSERT INTO notice_drafts (app, drafts) VALUES (?, ?) ON CONFLICT (app) DO UPDATE SET drafts = excluded.drafts'),
  };

  const until = (row) => new Date(Date.parse(row.at) + LIVE_DAYS * 24 * 3600_000);
  const isLive = (row) => !!row && !row.ended_at && until(row) > now();
  const toNotice = (row) => ({ id: row.id, app: row.app, at: row.at, style: row.style, ...JSON.parse(row.words), live: isLive(row), endedAt: row.ended_at ?? (isLive(row) ? null : until(row).toISOString()) });
  const words = ({ title, body, lines, href }) => JSON.stringify({ title, ...(lines ? { lines } : { body }), ...(href && { href }) });
  const missing = { ok: false, status: 404, error: 'not-found' };

  return {
    apps,

    /** Every notice, newest first, the live ones marked. */
    list: () => q.all.all().map(toNotice),

    /** The drafts a starting app announced with its manifest, in place of its last version's. */
    announce(slug, list) {
      if (!apps().includes(slug)) return;
      const drafts = cleanDrafts(list);
      const lost = (Array.isArray(list) ? list.length : 0) - drafts.length;
      if (lost > 0) log(`notices: ${lost} of ${slug}'s drafts can't be used`);
      q.putDrafts.run(slug, JSON.stringify(drafts));
    },

    /** Every draft by app. */
    drafts: () => Object.fromEntries(q.drafts.all().filter((r) => apps().includes(r.app)).map((r) => [r.app, JSON.parse(r.drafts)])),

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
          return [slug, isLive(row) ? { at: Date.parse(row.at), style: row.style, ...JSON.parse(row.words), ...(start(slug) && { start: true }) } : null];
        }),
      );
    },
  };
}
