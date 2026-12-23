// Dashboard's two HTTP faces. Every handler answers or returns false.
//
// The page's API, on the public port behind Cloudflare Access (server.mjs checks the token first):
//   GET  /api/state                   apps, manifests, values, revisions: everything the page draws
//   GET  /api/history?scope=&before=  revisions, newest first
//   PUT  /api/values/<scope>/<key>    { value, since } — value null goes back to built-in
//   POST /api/revert/<id>             puts back the value that revision replaced
//   PUT  /api/drafts/<id>             { scope, key, value } — an unapplied value, for the app's preview
//   DELETE /api/drafts/<id>           the draft was applied or discarded
//   DELETE /api/apps/<slug>           forgets a renamed or retired app (not listed, no values, quiet)
//   GET  /api/feedback                every feedback item with its reports, and the counts by status
//   PATCH /api/feedback/<id>          { status?, kind?, note? }
//   POST /api/feedback/<id>/merge     { into } — its reports become the other item's
//   POST /api/feedback/<id>/split     a merged report back out as an item of its own
//   DELETE /api/feedback/<id>         an item and its reports, gone (spam, a test)
//   PUT  /api/feedback/button/<slug>  { show } — the feedback button in that app, shown or not
//   PUT  /api/coffee                  { url } — the page the coffee row leads to, '' for none (coffee.mjs)
//   PUT  /api/coffee/<slug>           { show } — the coffee row in that app, shown or not
//   PUT  /api/texts/<row>             { lang, text } — what the feedback or coffee row says, '' for the
//                                     default (texts.mjs)
//   GET  /api/errors                  every error group (its last occurrences, errors per hour), the counts
//                                     by status, and the deploys of 30 days with the errors around each
//   GET  /api/errors/<id>             one group opened: every occurrence's time, the facts, a matching bug
//   PATCH /api/errors/<id>            { status?, note? }
//   POST /api/errors/<id>/ignore-like ignores this message from this app, now and from now on
//   PUT  /api/errors/reports/<slug>   { on } — error reports from that app, on or off
//   GET  /api/notes                   What's new's notes, hidden ones too, from Census (notes.mjs)
//   PUT  /api/notes                   { deploy, note, hidden?, text? } — hide, show, reword (text null: as shipped)
//   GET  /api/notices                 every update notice, newest first, the apps that take them, and
//                                     the drafts those announced (notices.mjs)
//   POST /api/notices                 { app, style, title: { en, de? }, body: { en, de? } or lines: [{ en, de? }] (2–6), href? } — out at once
//   PUT  /api/notices/<id>            the same without `app`: reworded, not shown again
//   POST /api/notices/<id>/end        taken back
//   DELETE /api/notices/<id>          gone from the list too
//
// The apps' API, on the internal port (the `ewolution` network only, never published):
//   PUT  /v1/manifest/<slug>          the app's ewo.config.json, its notice drafts included
//   GET  /v1/config/<slug>            { family, app } with an ETag; 304 while nothing changed
//   GET  /v1/resolved/<slug>          the values resolved here, for an app without a server
//   GET  /v1/draft/<slug>/<id>        { key, value, at } of a draft, for the app's preview; 404 when gone
//   POST /v1/feedback                 a visitor's report, relayed by the app's /_f (X-Site, X-Client);
//                                     kind 'errors' is a batch of the page's script errors (errors.mjs)
//   GET  /v1/feedback.js              the feedback button's script, relayed by the app's /_f.js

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

export async function readJson(req, max = MAX_BODY) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw Object.assign(new Error('too-large'), { status: 413 });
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
export function createPageApi(dashboard, { who = () => null, feedback = null, errors = null, deploys = null, notes = null, notices = null, coffee = null, texts = null } = {}) {
  return async function api(req, res) {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    if (!pathname.startsWith('/api/')) return false;
    const parts = pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const method = req.method;
    try {
      if (parts[0] === 'state' && parts.length === 1 && method === 'GET') {
        return json(res, 200, {
          ...dashboard.state(),
          ...(feedback && { feedback: feedback.counts(), feedbackOff: feedback.off() }),
          ...(errors && { errors: errors.counts(), errorsOn: errors.on() }),
          ...(coffee && { coffee: coffee.state() }),
          ...(texts && { texts: texts.state() }),
        });
      }
      if (parts[0] === 'coffee' && coffee && parts.length <= 2) {
        if (method !== 'PUT') return json(res, 405, { error: 'method' });
        if (parts[1] !== undefined && !SLUG.test(parts[1])) return json(res, 404, { error: 'not-found' });
        const body = await readJson(req);
        if (parts.length === 1) return answer(res, coffee.setPage(body?.url));
        if (typeof body?.show !== 'boolean') return json(res, 400, { error: 'no-show' });
        return answer(res, coffee.setOn(parts[1], body.show));
      }
      if (parts[0] === 'texts' && texts && parts.length === 2) {
        if (method !== 'PUT') return json(res, 405, { error: 'method' });
        const body = await readJson(req);
        return answer(res, texts.set(parts[1], body?.lang, body?.text));
      }
      if (parts[0] === 'errors' && errors) {
        if (parts.length === 1 && method === 'GET') {
          const list = deploys ? await deploys.list() : [];
          return json(res, 200, { groups: errors.list(), counts: errors.counts(), deploys: errors.aroundDeploys(list) });
        }
        if (parts[1] === 'reports' && parts.length === 3) {
          if (method !== 'PUT') return json(res, 405, { error: 'method' });
          if (!SLUG.test(parts[2])) return json(res, 404, { error: 'not-found' });
          const body = await readJson(req);
          if (typeof body?.on !== 'boolean') return json(res, 400, { error: 'no-on' });
          return answer(res, errors.setOn(parts[2], body.on));
        }
        const id = Number(parts[1]);
        if (!Number.isInteger(id) || id < 1 || parts.length > 3) return json(res, 404, { error: 'not-found' });
        if (parts[2] === 'ignore-like') return method === 'POST' ? answer(res, errors.ignoreLike(id)) : json(res, 405, { error: 'method' });
        if (parts.length === 3) return json(res, 404, { error: 'not-found' });
        if (method === 'GET') {
          const group = errors.detail(id);
          return group ? json(res, 200, group) : json(res, 404, { error: 'not-found' });
        }
        if (method === 'PATCH') return answer(res, errors.update(id, await readJson(req)));
        return json(res, 405, { error: 'method' });
      }
      if (parts[0] === 'feedback' && feedback) {
        if (parts.length === 1 && method === 'GET') return json(res, 200, { items: feedback.list(), counts: feedback.counts() });
        if (parts[1] === 'button' && parts.length === 3) {
          if (method !== 'PUT') return json(res, 405, { error: 'method' });
          if (!SLUG.test(parts[2])) return json(res, 404, { error: 'not-found' });
          const body = await readJson(req);
          if (typeof body?.show !== 'boolean') return json(res, 400, { error: 'no-show' });
          return answer(res, feedback.setShown(parts[2], body.show));
        }
        const id = Number(parts[1]);
        if (!Number.isInteger(id) || id < 1 || parts.length > 3) return json(res, 404, { error: 'not-found' });
        if (parts.length === 2 && method === 'PATCH') return answer(res, feedback.update(id, await readJson(req)));
        if (parts.length === 2 && method === 'DELETE') return answer(res, feedback.remove(id));
        if (parts[2] === 'split' && method === 'POST') return answer(res, feedback.split(id));
        if (parts[2] === 'merge' && method === 'POST') {
          const body = await readJson(req);
          const into = Number(body?.into);
          if (!Number.isInteger(into) || into < 1) return json(res, 400, { error: 'no-target' });
          return answer(res, feedback.merge(id, into));
        }
        return json(res, 405, { error: 'method' });
      }
      if (parts[0] === 'notes' && parts.length === 1 && notes) {
        if (method === 'GET') return answer(res, await notes.list());
        if (method === 'PUT') return answer(res, await notes.fix(await readJson(req)));
        return json(res, 405, { error: 'method' });
      }
      if (parts[0] === 'notices' && notices) {
        if (parts.length === 1 && method === 'GET') return json(res, 200, { notices: notices.list(), apps: notices.apps(), drafts: notices.drafts() });
        if (parts.length === 1 && method === 'POST') {
          const body = await readJson(req);
          return answer(res, notices.add(typeof body?.app === 'string' ? body.app : '', body));
        }
        const id = Number(parts[1]);
        if (parts.length > 1 && (!Number.isInteger(id) || id < 1 || parts.length > 3)) return json(res, 404, { error: 'not-found' });
        if (parts.length === 2 && method === 'PUT') return answer(res, notices.edit(id, await readJson(req)));
        if (parts.length === 2 && method === 'DELETE') return answer(res, notices.remove(id));
        if (parts.length === 3 && parts[2] === 'end' && method === 'POST') return answer(res, notices.end(id));
        return json(res, parts.length === 3 && parts[2] !== 'end' ? 404 : 405, { error: 'method' });
      }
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
      if (parts[0] === 'apps' && parts.length === 2 && method === 'DELETE') {
        if (!SLUG.test(parts[1])) return json(res, 404, { error: 'not-found' });
        return answer(res, dashboard.forget(parts[1]));
      }
      return json(res, parts[0] && ['state', 'history', 'values', 'revert', 'drafts', 'feedback', 'errors', 'apps', 'notes', 'notices', 'coffee'].includes(parts[0]) ? 405 : 404, { error: 'not-found' });
    } catch (error) {
      if (error.status) return json(res, error.status, { error: error.message });
      throw error;
    }
  };
}

/** The apps' API, for the internal port. */
/** Feedback bodies are small: text, a way to reach the sender, a few context fields. */
const FEEDBACK_BODY = 16 * 1024;

/**
 * The apps' API, for the internal port. `widget()` gives the feedback button's script as
 * `{ body, etag }`, or null before it's built.
 */
export function createAppApi(dashboard, { feedback = null, errors = null, notices = null, widget = () => null } = {}) {
  return async function api(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/v1/feedback.js' && feedback) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method' });
      const script = widget();
      if (!script) return json(res, 404, { error: 'not-built' });
      const headers = { etag: script.etag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
      if (req.headers['if-none-match'] === script.etag) return res.writeHead(304, headers).end(), true;
      res.writeHead(200, { ...headers, 'content-type': 'text/javascript; charset=utf-8', 'content-length': script.body.length });
      res.end(req.method === 'HEAD' ? undefined : script.body);
      return true;
    }
    if (pathname === '/v1/feedback' && feedback) {
      if (req.method !== 'POST') return json(res, 405, { error: 'method' });
      const slug = String(req.headers['x-site'] ?? '');
      if (!SLUG.test(slug)) return json(res, 400, { error: 'no-site' });
      try {
        const body = await readJson(req, FEEDBACK_BODY);
        const client = String(req.headers['x-client'] ?? '');
        // The same path carries the page's script errors, so no app's forwarder needs to change.
        if (body?.kind === 'errors') {
          if (!errors) return json(res, 400, { error: 'bad-kind' });
          const result = errors.intake(slug, body, { client });
          return result.ok ? json(res, 201, { ok: true }) : json(res, result.status, { error: result.error });
        }
        const result = feedback.intake(slug, body, { client });
        return result.ok ? json(res, 201, { ok: true }) : json(res, result.status, { error: result.error });
      } catch (error) {
        if (error.status) return json(res, error.status, { error: error.message });
        throw error;
      }
    }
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
        const manifest = await readJson(req);
        const result = dashboard.announce(slug, manifest);
        if (!result.ok) return json(res, result.status, { error: result.error, problems: result.problems });
        notices?.announce(slug, manifest.notices);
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
