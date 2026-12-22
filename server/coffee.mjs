// The "Buy me a coffee" row in the apps' settings (plans/coffee.md in the workspace): a plain link to
// the owner's page at a payment service, drawn by the feedback widget under its own row. Off in every
// app until the owner switches it on, and nowhere at all while there's no page to lead to.
//
// The script every app relays carries the link and the hosts where it's on (`withHosts`,
// server/feedback.mjs), so no app changes. The imprint link comes with it, so an app that asks for a
// coffee always says who is asking.

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS coffee_on (
    app TEXT PRIMARY KEY,            -- the row is switched on in this app
    at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coffee_page (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    url TEXT NOT NULL
  );
`;

/** The page's address as it's stored: https, no login in it; '' for none; null when it can't be one. */
export function cleanUrl(value) {
  if (typeof value !== 'string' || value.length > 200) return null;
  if (!value.trim()) return '';
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password ? url.href : null;
}

/** @param {{ supported?: (slug: string) => boolean, now?: () => Date, log?: (line: string) => void }} [options] supported: loads the feedback script (the catalogue's `feedback`) */
export function createCoffee(db, { supported = () => true, now = () => new Date(), log = console.log } = {}) {
  db.exec(SCHEMA);
  const q = {
    on: db.prepare('SELECT app FROM coffee_on ORDER BY app'),
    turnOn: db.prepare('INSERT INTO coffee_on (app, at) VALUES (?, ?) ON CONFLICT (app) DO NOTHING'),
    turnOff: db.prepare('DELETE FROM coffee_on WHERE app = ?'),
    page: db.prepare('SELECT url FROM coffee_page WHERE id = 1'),
    setPage: db.prepare('INSERT INTO coffee_page (id, url) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET url = excluded.url'),
  };
  const url = () => q.page.get()?.url ?? '';
  const on = () => q.on.all().map((r) => r.app).filter(supported);

  return {
    /** For Dashboard's page: the address and the apps switched on. */
    state: () => ({ url: url(), on: on() }),

    /** For the widget: the address and each app's host with its name, or null while nothing shows. */
    live(entries) {
      const page = url();
      const slugs = new Set(on());
      const apps = Object.fromEntries(entries.filter((a) => slugs.has(a.slug)).map((a) => [a.host, a.name]));
      return page && Object.keys(apps).length ? { url: page, apps } : null;
    },

    /** The row in one app, on or off. On needs a page to lead to. */
    setOn(slug, show) {
      if (!supported(slug)) return { ok: false, status: 404, error: 'unsupported' };
      if (show && !url()) return { ok: false, status: 409, error: 'no-coffee-page' };
      if (show) q.turnOn.run(slug, now().toISOString());
      else q.turnOff.run(slug);
      log(`coffee: ${show ? 'on' : 'off'} in ${slug}`);
      return { ok: true };
    },

    /** The page every row leads to; '' takes the rows out everywhere, the switches stay as they are. */
    setPage(value) {
      const next = cleanUrl(value);
      if (next === null) return { ok: false, status: 400, error: 'bad-url' };
      q.setPage.run(next);
      log(`coffee: the page is ${next || 'gone'}`);
      return { ok: true, url: next };
    },
  };
}
