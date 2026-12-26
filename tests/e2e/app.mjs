// What Folio's browser-test runner needs to know about Dashboard (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs dashboard         [--grep words] [--browser webkit]
// Local only, never in CI. A throwaway database with the mock's example data (server/mock.mjs), Access
// off, and stand-ins for Census and the landing: no real app, setting or notice is touched.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createDashboard } from '../../server/dashboard.mjs';
import { createErrors } from '../../server/errors.mjs';
import { createFeedback } from '../../server/feedback.mjs';
import { seedErrors, seedFeedback, seedMock } from '../../server/mock.mjs';
import { notesFixture } from '../../server/notes.mjs';
import { createNotices } from '../../server/notices.mjs';
import { openStore } from '../../server/store.mjs';

const fixtures = new URL('../../fixtures/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('../../server/catalog.json', import.meta.url), 'utf8'));
const has = (slug) => catalog.apps.some((a) => a.slug === slug);

const notes = notesFixture();
let deploys = [];
const stand = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (pathname === '/landing.json') return res.writeHead(200).end(readFileSync(new URL('manifests/landing.json', fixtures)));
  if (pathname === '/v1/deploys') return json(200, { deploys });
  if (pathname === '/v1/notes' && req.method === 'GET') return json(200, { notes: notes.list() });
  if (pathname === '/v1/notes') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const note = notes.fix(JSON.parse(body));
    return note ? json(200, { note }) : json(404, {});
  }
  json(200, {});
});
stand.listen(0, '127.0.0.1');
await once(stand, 'listening');
stand.unref();
const STAND = `http://127.0.0.1:${stand.address().port}`;

function seed(data) {
  const store = openStore(path.join(data, 'dashboard.db'));
  seedMock(createDashboard(store, { catalog }));
  const known = has;
  const supported = (slug) => catalog.apps.some((a) => a.slug === slug && a.feedback === true);
  seedFeedback(createFeedback(store.db, { known, supported }));
  const clock = { now: null };
  const errors = createErrors(store.db, { now: () => clock.now ?? new Date(), bugReports: () => [], apps: () => catalog.apps.map((a) => a.slug), known, supported, byDefault: () => false });
  deploys = seedErrors(errors, clock)().map((d) => ({ site: d.app, ts: Date.parse(d.at), ok: true, notes: d.notes }));
  // The runner takes an "undefined" on a page for a slip in our own words.
  store.db.exec("UPDATE error_groups SET message = replace(replace(message, 'undefined', 'nothing'), 'null', 'none')");
  createNotices(store.db, { apps: () => catalog.apps.filter((a) => a.notices).map((a) => a.slug) }).add('clinch', {
    style: 'banner',
    title: { en: 'Stats for every team', de: 'Statistik für jedes Team' },
    body: { en: 'A new tab shows each team’s leaders.' },
    href: '/stats',
  });
  store.close();
}

async function open(t, where, options = {}) {
  const page = await t.page({ ...t.DESK, lang: 'en', ...options });
  await page.goto(t.base + where);
  await page.locator('main h1').waitFor();
  return page;
}
/** As Cloudflare Access answers once the login has run out: a redirect fetch may see and not follow. */
const signedOut = (page, which) =>
  page.evaluate((only) => {
    const real = (window.realFetch ??= window.fetch);
    window.fetch = async (url, init) => {
      if (only && (init?.method ?? 'GET') === 'GET') return real(url, init);
      if (init?.redirect === 'manual') return { type: 'opaqueredirect', ok: false, status: 0 };
      throw new TypeError('Failed to fetch');
    };
  }, which === 'writes');
const loadsOf = (page) => {
  const seen = { loads: 0 };
  page.on('request', (r) => r.isNavigationRequest() && r.frame() === page.mainFrame() && seen.loads++);
  return seen;
};
const comeBack = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const history = async (t, scope) => (await (await fetch(`${t.base}/api/history?scope=${scope}`)).json()).items;
const said = (page, text) => page.locator('ewo-toaster').getByText(text).last().waitFor();
/** Changes the height of the first tile in Atrium's phone wall: a draft that waits for Apply. */
async function arrange(page) {
  await page.locator('.editor > .chips ewo-segmented').getByText(/^Phone/).click();
  await page.locator('.lrow ewo-segmented').nth(1).getByText('470').click();
  await page.locator('.apply').waitFor();
}
const FAILS = /Failed to load resource|Load failed|access control|ERR_FAILED|net::/i;

export default {
  start: {
    env: ({ data }) => {
      seed(data);
      return { INTERNAL_PORT: '0', DASHBOARD_DATA: data, DASHBOARD_OPEN: '1', DASHBOARD_CENSUS: STAND, DASHBOARD_MANIFESTS: `landing=${STAND}/landing.json`, DASHBOARD_OPS: 'fixtures/ops.json' };
    },
  },
  align: 'the menu is a column at the left, there is no header',
  pages: [
    { name: 'overview', path: '/', ready: '.strip, main ewo-empty' }, // offline it opens and says so: the settings are always the server's
    { name: 'family', path: '/family', ready: '.split' },
    { name: 'app', path: '/apps/yksi', ready: '.apphd' },
    { name: 'wall', path: '/apps/atrium/wall', ready: '.editor' },
    { name: 'pins', path: '/apps/landing/pins', ready: '.pick' },
    { name: 'games', path: '/apps/aale-spiele/games', ready: '.lrow' },
    { name: 'history', path: '/history', ready: '.hist' },
    { name: 'feedback', path: '/feedback', ready: '.list .it' },
    { name: 'buttons', path: '/feedback/button', ready: '.grid' },
    { name: 'errors', path: '/errors', ready: '.list .it' },
    { name: 'reports', path: '/errors/reports', ready: '.grid' },
    { name: "what's new", path: '/whats-new', ready: '.list .it' },
  ].map((p, i) => (i ? { ...p, offline: false } : p)),
  langKey: 'ewo:lang',
  // Folio's table scrolls sideways inside its own shadow root, which the check can't see.
  layoutSkip: ['ewo-table *'],
  sheets: [{ name: 'settings', opener: (page) => page.locator('ewo-settings-button button').locator('visible=true') }],

  tests: {
    'a login that has run out leads to the login, once': async (t) => {
      const page = await open(t, '/');
      t.quiet(FAILS);
      const seen = loadsOf(page);
      await signedOut(page);
      await comeBack(page);
      await t.until(() => seen.loads === 1, 'the page to load anew');
      await page.locator('.strip').waitFor();
      await signedOut(page);
      await comeBack(page);
      await page.waitForTimeout(1500);
      assert.equal(seen.loads, 1, 'it goes round in circles');
    },
    'a login that has run out leaves an arranged wall alone': async (t) => {
      const page = await open(t, '/apps/atrium/wall');
      const seen = loadsOf(page);
      await arrange(page);
      await signedOut(page);
      await comeBack(page);
      await said(page, 'Your sign-in has run out.');
      await page.locator('.apply').waitFor();
      assert.equal(seen.loads, 0);
    },
    'a change without a login says so and goes back': async (t) => {
      const page = await open(t, '/apps/stichle');
      const seen = loadsOf(page);
      const box = page.locator('ewo-switch').first();
      const before = await box.evaluate((el) => el.checked);
      await signedOut(page);
      await box.click();
      await said(page, 'Your sign-in has run out, so that wasn’t saved.');
      await t.until(async () => (await box.evaluate((el) => el.checked)) === before, 'the switch to go back');
      assert.equal(seen.loads, 0);
    },
    'a wall that couldn’t be applied is still there to apply': { only: 'chromium', async run(t) {
      const page = await open(t, '/apps/atrium/wall');
      t.quiet(FAILS);
      await arrange(page);
      await page.route('**/api/values/atrium/wall', (route) => route.abort());
      await page.locator('.apply').getByRole('button', { name: 'Apply' }).click();
      await said(page, /wasn’t saved/);
      await page.locator('.apply').waitFor();
      await page.unroute('**/api/values/atrium/wall');
      await page.locator('.apply').getByRole('button', { name: 'Apply' }).click();
      await page.locator('.apply').waitFor({ state: 'detached' });
      const [last] = await history(t, 'atrium');
      assert.ok(Object.values(last.after.narrow.heights).includes(470));
    } },
    'an answer from before a change doesn’t undo it': async (t) => {
      const slug = t.engine === 'webkit' ? 'pitcher' : 'linea';
      const page = await open(t, '/feedback/button');
      const box = page.locator('li.app').filter({ hasText: slug === 'linea' ? 'Linea' : 'Pitcher' }).locator('ewo-switch').first();
      let let_go;
      const held = new Promise((r) => (let_go = r));
      let asked = 0;
      await page.route('**/api/state', async (route) => {
        if (asked++) return route.continue();
        const old = await route.fetch();
        await held;
        await route.fulfill({ response: old });
      });
      await comeBack(page);
      await t.until(() => asked === 1, 'the state to be asked for');
      const saved = page.waitForResponse('**/api/feedback/button/*');
      await box.click();
      await saved;
      let_go();
      await page.waitForTimeout(600);
      assert.equal(await box.evaluate((el) => el.checked), false);
    },
    'a half-written notice is asked about before it goes': async (t) => {
      const page = await open(t, '/errors');
      await page.locator('a[href="/whats-new"]:visible').first().click();
      const ask = page.locator('ewo-sheet.leave[open]');
      const title = page.locator('form ewo-field').first();
      const nav = (at) => page.locator(`a[href="${at}"]:visible`).first();
      await page.getByRole('button', { name: 'New notice' }).click();
      // Nothing written: it lets go without a word.
      await nav('/history').click();
      await page.getByRole('heading', { name: 'History' }).first().waitFor();
      assert.equal(await ask.count(), 0);
      await nav('/whats-new').click();
      await page.getByRole('button', { name: 'New notice' }).click();
      await title.locator('input').fill('Half a thought');
      await nav('/history').click();
      await ask.waitFor();
      await ask.getByRole('button', { name: 'Keep writing' }).click();
      await ask.waitFor({ state: 'detached' });
      assert.equal(await title.locator('input').inputValue(), 'Half a thought');
      // The browser's Back too, and the address stays the page's.
      await page.goBack().catch(() => {});
      await ask.waitFor();
      await t.until(() => new URL(page.url()).pathname === '/whats-new', 'the address to come back');
      await ask.getByRole('button', { name: 'Leave', exact: true }).click();
      await t.until(() => new URL(page.url()).pathname === '/history', 'Back to go on');
      await page.locator('form').waitFor({ state: 'detached' });
    },
    'out of reach is said, and goes when it’s back': async (t) => {
      const page = await open(t, '/family');
      t.quiet(FAILS);
      await page.route('**/api/state', (route) => route.abort());
      await comeBack(page);
      const away = page.locator('.away');
      await away.waitFor();
      assert.match(await away.innerText(), /can’t be reached.*\d\d:\d\d/s);
      await page.unroute('**/api/state');
      await away.getByRole('button', { name: 'Try again' }).click();
      await away.waitFor({ state: 'detached' });
    },
    'a double click on Delete asks, it doesn’t delete': async (t) => {
      const page = await open(t, '/feedback');
      await page.locator('.it .row').first().click();
      const before = (await (await fetch(`${t.base}/api/feedback`)).json()).items.length;
      await page.locator('.detail .acts ewo-button').last().dblclick();
      await page.getByRole('button', { name: 'Delete for good?' }).waitFor();
      assert.equal((await (await fetch(`${t.base}/api/feedback`)).json()).items.length, before);
    },
    'a double click on Unpin frees one place': async (t) => {
      const page = await open(t, '/apps/landing/pins');
      await page.locator('.pick .lrow ewo-button').first().dblclick();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.pick .lrow ewo-button').count(), 2);
    },
    'a double click on Revert takes back one change': { only: 'chromium', async run(t) {
      const put = (key, value) => fetch(`${t.base}/api/values/skibbo/${key}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ value }) });
      assert.equal((await put('motion', 'full')).status, 200);
      assert.equal((await put('lang', 'en')).status, 200);
      const page = await open(t, '/apps/skibbo');
      const revert = page.locator('.hist tbody tr').nth(1).locator('ewo-button');
      await revert.click();
      await page.waitForTimeout(150);
      await page.locator('.hist tbody tr').nth(1).locator('ewo-button').click();
      await page.waitForTimeout(600);
      assert.equal((await history(t, 'skibbo')).length, 3);
    } },
    'a mangled address shows the page that isn’t there': async (t) => {
      const page = await t.page({ ...t.DESK, lang: 'en' });
      await page.goto(`${t.base}/apps/%E0%A4`);
      await page.locator('main ewo-empty').waitFor();
    },
    'Back stays in Dashboard after a reload, and a double tap goes one step': async (t) => {
      const page = await t.page({ ...t.PHONE, lang: 'en' });
      await page.goto(t.base);
      await page.locator('a.row').first().waitFor();
      for (const slug of ['clinch', 'atrium']) {
        await page.locator(`main a[href="/apps/${slug}"]`).evaluate((el) => el.click());
        await page.locator('.apphd').waitFor();
        if (slug === 'clinch') await page.locator('.brand').locator('visible=true').click();
        await page.locator(slug === 'clinch' ? '.strip' : '.apphd').waitFor();
      }
      await page.reload();
      await page.locator('.apphd').waitFor();
      await page.locator('.topr > ewo-button').dblclick();
      await page.waitForTimeout(500);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.equal(await page.evaluate(() => window.history.state?.depth), 2);
    },
    'an error’s details that don’t come can be asked for again': async (t) => {
      const page = await open(t, '/errors');
      t.quiet(FAILS);
      let failed = 0;
      await page.route(/\/api\/errors\/\d+$/, (route) => (failed++ ? route.continue() : route.abort()));
      await page.locator('.it .row').first().click();
      await page.locator('.detail').getByRole('button', { name: 'Try again' }).click();
      await page.locator('.detail .chart').waitFor();
    },
    'an app without an icon doesn’t cost the next one its own': async (t) => {
      const page = await t.page({ ...t.DESK, lang: 'en' });
      t.quiet(/404|Failed to load/);
      await page.route('**/apps/clinch.svg', (route) => route.fulfill({ status: 404, body: '' }));
      await page.goto(`${t.base}/apps/clinch`);
      await page.locator('.apphd .lt').waitFor();
      await page.locator('.side a[href="/apps/yksi"]').click();
      await page.locator('.apphd img').waitFor();
    },
  },
};
