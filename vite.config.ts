import { existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
// @ts-expect-error: plain .mjs modules shared with the production server
import { createAppApi, createPageApi } from './server/api.mjs';
// @ts-expect-error: as above
import { createDashboard } from './server/dashboard.mjs';
// @ts-expect-error: as above
import { openStore } from './server/store.mjs';
// @ts-expect-error: as above
import { createDeploys } from './server/deploys.mjs';
import { createCoffee } from './server/coffee.mjs';
import { createTexts } from './server/texts.mjs';
import { createErrors } from './server/errors.mjs';
import { bugReports, byHost, createFeedback, withHosts } from './server/feedback.mjs';
// @ts-expect-error: as above
import { createNotices } from './server/notices.mjs';
// @ts-expect-error: as above
import { createNotes, notesFixture } from './server/notes.mjs';
// @ts-expect-error: as above
import { noticeDraftsFixture, opsFixture, seedErrors, seedFeedback, seedMock } from './server/mock.mjs';

// The dev server answers /api (the page's API) and /v1 (the apps' API, on its own port in
// production) with the same code as production. `npm run dev` keeps its database in .dev/data, empty
// until an app announces itself to /v1; `npm run mock` starts .dev/mock afresh with every fixture
// manifest announced, the ops fixture and a few example changes. Access stays off.
function dashboardRoutes(): Plugin {
  const mock = process.env.DASHBOARD_MOCK === '1';
  let routes: Array<(req: any, res: any) => Promise<boolean>> | undefined;
  const ready = () => {
    if (routes) return routes;
    const dir = mock ? '.dev/mock' : '.dev/data';
    if (mock) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const catalog = JSON.parse(readFileSync(new URL('./server/catalog.json', import.meta.url), 'utf8'));
    const store = openStore(`${dir}/dashboard.db`);
    const dashboard = createDashboard(store, { catalog, ops: mock ? opsFixture : () => ({}) });
    type Entry = { slug: string; host: string; feedback?: boolean; errors?: boolean; notices?: boolean | 'start' };
    const feedback = createFeedback(store.db, {
      known: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug),
      supported: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug && a.feedback === true),
    });
    // The mock's clock moves while it seeds a week of errors; otherwise it's the real one.
    const clock: { now: Date | null } = { now: null };
    const errors = createErrors(store.db, {
      now: () => clock.now ?? new Date(),
      bugReports: (slug: string) => bugReports(feedback, slug),
      apps: () => catalog.apps.map((a: Entry) => a.slug),
      known: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug),
      supported: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug && a.feedback === true),
      byDefault: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug && a.errors === true),
    });
    if (mock) seedMock(dashboard, { examples: process.env.DASHBOARD_EXAMPLES !== '0' });
    if (mock && process.env.DASHBOARD_EXAMPLES !== '0') seedFeedback(feedback);
    const fixture = mock && process.env.DASHBOARD_EXAMPLES !== '0' ? seedErrors(errors, clock) : undefined;
    const deploys = createDeploys({ url: process.env.DASHBOARD_CENSUS ?? '', ...(mock && { fixture: fixture ?? (() => []) }) });
    const notices = createNotices(store.db, { apps: () => catalog.apps.filter((a: Entry) => a.notices).map((a: Entry) => a.slug), start: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug && a.notices === 'start') });
    if (mock && process.env.DASHBOARD_EXAMPLES !== '0') notices.announce('clinch', noticeDraftsFixture());
    const coffee = createCoffee(store.db, { supported: (slug: string) => catalog.apps.some((a: Entry) => a.slug === slug && a.feedback === true) });
    const texts = createTexts(store.db);
    // The widget as `npm run build` last made it (dist/widget/feedback.js), for /v1/feedback.js.
    const widget = () => {
      const file = new URL('./dist/widget/feedback.js', import.meta.url);
      if (!existsSync(file)) return null;
      const host = (slug: string) => catalog.apps.find((a: Entry) => a.slug === slug)?.host ?? [];
      return withHosts(readFileSync(file), { off: feedback.off().flatMap(host), errorsOn: errors.on().flatMap(host), notices: byHost(notices.live(), host), coffee: coffee.live(catalog.apps), texts: texts.state() });
    };
    // What's new's notes: a real Census when DASHBOARD_CENSUS names one, else the mock's stand-in.
    const notes = createNotes({ url: process.env.DASHBOARD_CENSUS ?? '', ...(mock && !process.env.DASHBOARD_CENSUS && { fixture: notesFixture() }) });
    routes = [createPageApi(dashboard, { who: () => 'dev@localhost', feedback, errors, deploys, notes, notices, coffee, texts }), createAppApi(dashboard, { feedback, errors, notices, widget })];
    return routes;
  };
  const middleware = async (req: any, res: any, next: (error?: unknown) => void) => {
    try {
      for (const route of ready()) if (await route(req, res)) return;
      next();
    } catch (error) {
      next(error);
    }
  };
  return {
    name: 'dashboard-routes',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

// public/boot.js runs before the first paint (the theme, the splash). As a file it would put a network
// round trip in front of the first pixel, which an installed app shows as a white screen, so the build
// writes it into the page (Fundus's pattern). The server allows it by its hash (server/server.mjs).
function inlineBoot(): Plugin {
  return {
    name: 'dashboard-inline-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const tag = '<script src="/boot.js"></script>';
        if (!html.includes(tag)) throw new Error('index.html no longer loads /boot.js the same way');
        const code = await readFile('public/boot.js', 'utf8');
        if (/<\/script/i.test(code)) throw new Error('boot.js holds a </script and cannot be inlined');
        return html.replace(tag, () => `<script>\n${code.trimEnd()}\n    </script>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [svelte(), dashboardRoutes(), inlineBoot()],
  // Local only; the NAS port comes from the registry in Phase 3. 127.0.0.1, not localhost (IPv4 only).
  server: { host: '127.0.0.1', port: 7610, strictPort: true },
  preview: { host: '127.0.0.1', port: 7611, strictPort: true },
  build: {
    target: 'es2022',
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
    // The CSP allows fonts from 'self' only, not data: (learnings/toolchain.md).
    assetsInlineLimit: 0,
  },
});
