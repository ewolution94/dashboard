// Dashboard's two HTTP faces. Every handler answers or returns false.
//
// The page's API, on the public port behind Cloudflare Access (server.mjs checks the token first):
//   GET  /api/state                   apps, manifests, values, revisions: everything the page draws
//   GET  /api/history?scope=&before=  revisions, newest first
//   PUT  /api/values/<scope>/<key>    { value, since } — value null goes back to built-in
//   POST /api/revert/<id>             puts back the value that revision replaced
//   PUT  /api/drafts/<id>             { scope, key, value } — an unapplied value, for the app's preview
//   DELETE /api/drafts/<id>           the draft was applied or discarded
//
// The apps' API, on the internal port (the `ewolution` network only, never published):
//   PUT  /v1/manifest/<slug>          the app's ewo.config.json
//   GET  /v1/config/<slug>            { family, app } with an ETag; 304 while nothing changed
//   GET  /v1/resolved/<slug>          the values resolved here, for an app without a server
//   GET  /v1/draft/<slug>/<id>        { key, value, at } of a draft, for the app's preview; 404 when gone

const MAX_BODY = 256 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEY = /^[a-zA-Z][\w.-]{0,63}$/;
/** 128 random bits, base64url: the page makes it, and only someone holding the link has it. */
const DRAFT = /^[A-Za-z0-9_-]{22}$/;

export function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
  return true;
}

export async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('too-large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  } catch {
    throw Object.assign(new Error('bad-json'), { status: 400 });
  }
}

const answer = (res, result, ok = (r) => r) => (result.ok ? json(res, 200, ok(result)) : json(res, result.status, { error: result.error, ...(result.problems && { problems: result.problems }), ...('current' in result && { current: result.current, rev: result.rev }) }));

/** The page's API. `who(req)` names the signed-in person for the history. */
export function createPageApi(dashboard, { who = () => null } = {}) {
  return async function api(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (!pathname.startsWith('/api/')) return false;
    const parts = pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const method = req.method;
    try {
      if (parts[0] === 'state' && parts.length === 1 && method === 'GET') return json(res, 200, dashboard.state());
      if (parts[0] === 'history' && parts.length === 1 && method === 'GET') {
        const scope = searchParams.get('scope');
        const before = Number(searchParams.get('before') ?? '') || undefined;
        const limit = Math.min(500, Math.max(1, Number(searchParams.get('limit') ?? '') || 100));
        if (scope !== null && scope !== 'family' && !SLUG.test(scope)) return json(res, 400, { error: 'bad-scope' });
        return json(res, 200, dashboard.history({ scope, before, limit }));
      }
      if (parts[0] === 'values' && parts.length === 3 && method === 'PUT') {
        const [, scope, key] = parts;
        if ((scope !== 'family' && !SLUG.test(scope)) || !KEY.test(key)) return json(res, 404, { error: 'not-found' });
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || !('value' in body)) return json(res, 400, { error: 'no-value' });
        const since = Number.isInteger(body.since) ? body.since : undefined;
        return answer(res, dashboard.set(scope, key, body.value, { since, by: await who(req) }));
      }
      if (parts[0] === 'revert' && parts.length === 2 && method === 'POST') {
        const id = Number(parts[1]);
        if (!Number.isInteger(id) || id < 1) return json(res, 404, { error: 'not-found' });
        return answer(res, dashboard.revert(id, { by: await who(req) }));
      }
      if (parts[0] === 'drafts' && parts.length === 2 && (method === 'PUT' || method === 'DELETE')) {
        const id = parts[1];
        if (!DRAFT.test(id)) return json(res, 404, { error: 'not-found' });
        if (method === 'DELETE') return answer(res, dashboard.dropDraft(id));
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || !('value' in body)) return json(res, 400, { error: 'no-value' });
        if (typeof body.scope !== 'string' || !SLUG.test(body.scope) || typeof body.key !== 'string' || !KEY.test(body.key)) return json(res, 404, { error: 'not-found' });
        return answer(res, dashboard.putDraft(id, body.scope, body.key, body.value));
      }
      return json(res, parts[0] && ['state', 'history', 'values', 'revert', 'drafts'].includes(parts[0]) ? 405 : 404, { error: 'not-found' });
    } catch (error) {
      if (error.status) return json(res, error.status, { error: error.message });
      throw error;
    }
  };
}

/** The apps' API, for the internal port. */
export function createAppApi(dashboard) {
  return async function api(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    const d = pathname.match(/^\/v1\/draft\/([^/]+)\/([^/]+)$/);
    if (d) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method' });
      const draft = SLUG.test(d[1]) && DRAFT.test(d[2]) ? dashboard.draft(d[1], d[2]) : null;
      return draft ? json(res, 200, draft) : json(res, 404, { error: 'no-draft' });
    }
    const m = pathname.match(/^\/v1\/(manifest|config|resolved)\/([^/]+)$/);
    if (!m) return false;
    const [, what, slug] = m;
    if (!SLUG.test(slug)) return json(res, 404, { error: 'not-found' });
    try {
      if (what === 'manifest' && req.method === 'PUT') {
        const result = dashboard.announce(slug, await readJson(req));
        if (!result.ok) return json(res, result.status, { error: result.error, problems: result.problems });
        if (result.problems.length) console.warn(`manifest ${slug}: ${result.problems.join('; ')}`);
        res.writeHead(204).end();
        return true;
      }
      if (what === 'config' && (req.method === 'GET' || req.method === 'HEAD')) {
        const result = dashboard.config(slug, req.headers['if-none-match']);
        if (result.status === 304) {
          res.writeHead(304, { etag: result.etag, 'cache-control': 'no-cache' }).end();
          return true;
        }
        return json(res, 200, req.method === 'HEAD' ? undefined : result.body, { etag: result.etag, 'cache-control': 'no-cache' });
      }
      if (what === 'resolved' && req.method === 'GET') {
        const result = dashboard.resolved(slug);
        // No manifest yet: an empty object, which the page reads as "built-in" (spike 3's `{}`).
        return json(res, 200, result?.body ?? {}, { etag: result?.etag ?? '"none"', 'cache-control': 'no-cache' });
      }
      return json(res, 405, { error: 'method' });
    } catch (error) {
      if (error.status) return json(res, error.status, { error: error.message });
      throw error;
    }
  };
}
