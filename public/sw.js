/**
 * The offline shell, the same pattern as Cantina's (cantina/public/sw.js).
 *
 * Installed, Dashboard opens like an app: instantly, and without a signal still showing its page
 * (which then says it can't reach Dashboard); the settings themselves always come from the server.
 *
 * The rules:
 *
 *  - **Navigations go to the network first, as the original request**, so an expired Cloudflare
 *    Access session redirects to the login instead of failing (Prospekt's worker). The shell is only
 *    served from cache when the network actually fails, so a deploy always reaches the installed app.
 *  - **Fingerprinted files go to the cache first.** Everything under /assets/ carries a
 *    content hash, so a hit is always correct.
 *  - **Everything else of ours is network-first, cache as a fallback**: boot.js, the icons and
 *    the manifest keep their names across deploys.
 *  - **The API is never touched**: the settings and their history are always the server's.
 *  - **The health check is never touched** (/healthz).
 *
 * To retire this worker, ship one whose `install` calls `self.registration.unregister()`.
 */

/** Bump to evict everything a previous version cached. */
const VERSION = 'v2';
const SHELL = `dashboard-shell-${VERSION}`;
const ASSETS = `dashboard-assets-${VERSION}`;
const MINE = [SHELL, ASSETS];

/** The document every path is served from; also the offline fallback. */
const SHELL_URL = '/';

/**
 * The page with every file it names and the fonts its stylesheet names. Reading them back out of the
 * HTML is what lets the *first* visit survive going offline: the page's own requests on that visit
 * happen before this worker controls it. The page goes in last: until everything it needs is here, the
 * copy from before stays, which is whole.
 */
async function keepShell(response) {
  const html = await response.clone().text();
  // Not the iOS launch images: iOS fetches the one it needs itself, and there are 22 of them.
  const named = [...html.matchAll(/["'(](\/[A-Za-z0-9._/-]+\.(?:js|css|svg|png|webmanifest))["')]/g)]
    .map((m) => m[1])
    .filter((href) => !href.startsWith('/splash/'));
  const shell = await caches.open(SHELL);
  const assets = await caches.open(ASSETS);
  const keep = async (href) => {
    const cache = href.startsWith('/assets/') ? assets : shell;
    let file = cache === assets ? await assets.match(href) : undefined;
    if (!file) {
      file = await fetch(href, { cache: 'reload' });
      if (!storable(file)) throw new Error(`${href}: ${file.status}`);
      await cache.put(href, file.clone());
    }
    if (!href.endsWith('.css')) return;
    const fonts = [...(await file.text()).matchAll(/url\((\/assets\/[A-Za-z0-9._-]+\.woff2)\)/g)].map((m) => m[1]);
    await Promise.all([...new Set(fonts)].map(keep));
  };
  await Promise.all([...new Set(named)].map(keep));
  await shell.put(SHELL_URL, response);
}

// A download that fails fails the install: the worker before, and its copy, stay in charge.
self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(SHELL_URL, { cache: 'reload' })
      .then((response) => {
        if (!storable(response)) throw new Error('no page to keep');
        return keepShell(response);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !MINE.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Only a real, own-origin 200 is worth keeping. */
function storable(response) {
  return response && response.status === 200 && response.type === 'basic';
}

async function matchIn(cacheName, request) {
  const cache = await caches.open(cacheName);
  return cache.match(request);
}

async function fromCacheFirst(request, cacheName) {
  const hit = await matchIn(cacheName, request);
  if (hit) return hit;
  const response = await fetch(request);
  if (storable(response)) {
    const copy = response.clone();
    void caches.open(cacheName).then((cache) => cache.put(request, copy));
  }
  return response;
}

async function fromNetworkFirst(request, cacheName) {
  try {
    // `no-store`, or "network first" quietly becomes "HTTP cache first".
    const response = await fetch(request, { cache: 'no-store' });
    if (storable(response)) {
      const copy = response.clone();
      void caches.open(cacheName).then((cache) => cache.put(request, copy));
    }
    return response;
  } catch (error) {
    const hit = await matchIn(cacheName, request);
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/healthz') return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/cdn-cgi/')) return;

  if (request.mode === 'navigate') {
    // Every path is served the same document, so one cached entry answers all.
    event.respondWith(
      (async () => {
        try {
          // The request itself (mode navigate), so a redirect to Access's login is followed by the
          // browser; a fetch of its URL would fail on the cross-site redirect and serve the cache.
          const response = await fetch(request);
          if (storable(response)) {
            event.waitUntil(keepShell(response.clone()).catch(() => undefined));
          }
          return response;
        } catch {
          return (await matchIn(SHELL, SHELL_URL)) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(fromCacheFirst(request, ASSETS));
    return;
  }

  event.respondWith(fromNetworkFirst(request, SHELL));
});
