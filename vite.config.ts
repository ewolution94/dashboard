import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
// @ts-expect-error: plain .mjs modules shared with the production server
import { createAppApi, createPageApi } from './server/api.mjs';
// @ts-expect-error: as above
import { createDashboard } from './server/dashboard.mjs';
// @ts-expect-error: as above
import { openStore } from './server/store.mjs';
// @ts-expect-error: as above
import { opsFixture, seedMock } from './server/mock.mjs';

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
    const dashboard = createDashboard(openStore(`${dir}/dashboard.db`), { catalog, ops: mock ? opsFixture : () => ({}) });
    if (mock) seedMock(dashboard, { examples: process.env.DASHBOARD_EXAMPLES !== '0' });
    routes = [createPageApi(dashboard, { who: () => 'dev@localhost' }), createAppApi(dashboard)];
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

export default defineConfig({
  plugins: [svelte(), dashboardRoutes()],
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
