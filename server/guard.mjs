// Who may reach the public port. Cloudflare Access signs every request it lets through; one that
// skipped Cloudflare (the LAN port) has no token and is refused. Without Access configured, Dashboard
// refuses everything but the public paths, unless it runs open on purpose (locally, CI's smoke test).

// What a browser may fetch without Access's cookie (iOS asks for home-screen icons without it).
const PUBLIC = /^\/(?:healthz|icons\/[\w.-]+|icon\.svg|favicon\.ico|manifest\.webmanifest|splash\/[\w.-]+)$/;

/**
 * @param {{ access: { check(req: import('node:http').IncomingMessage): Promise<string | undefined> } | null, open: boolean }} options
 * @returns {(req: import('node:http').IncomingMessage) => Promise<{ ok: true, email: string | null } | { ok: false, status: number, text: string }>}
 */
export function createGuard({ access, open }) {
  return async function guard(req) {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (PUBLIC.test(pathname)) return { ok: true, email: null };
    if (!access && !open) return { ok: false, status: 503, text: 'Dashboard is not protected yet: set DASHBOARD_ACCESS_TEAM and DASHBOARD_ACCESS_AUD.' };
    let email = null;
    if (access) {
      email = (await access.check(req)) ?? null;
      if (!email) return { ok: false, status: 403, text: 'Sign in through dashboard.ewolution.cloud.' };
    }
    // A write from the page comes only from Dashboard's own origin (browsers send Sec-Fetch-Site on
    // every fetch, so a form or a script on another site can't get one through), and only as JSON.
    if (pathname.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD') {
      const sameOrigin = req.headers['sec-fetch-site'] === 'same-origin';
      const asJson = /^application\/json\b/.test(req.headers['content-type'] ?? '');
      if (!sameOrigin || !asJson) return { ok: false, status: 403, text: 'Changes come from Dashboard’s own page only.' };
    }
    return { ok: true, email };
  };
}
