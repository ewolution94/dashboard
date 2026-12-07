// The page's script errors, sent to Dashboard on their own where the app's error reports are on
// (plans/error-inbox.md in the workspace, Phase 2). feedback.ts starts it; the batch goes to the app's
// /_f with kind 'errors', the same path as a feedback report, so no app's forwarder changes, and
// Dashboard's server/errors.mjs scrubs, groups and keeps it.
//
// What leaves the page: the message, the stack's frames from this page's own scripts (anyone else's
// only as "extension" or "other origin"), the path without query, hash or keys, the app's build, a
// coarse browser, the viewport, language, online or not, how long the page had been open. Nothing from
// the page's text or fields. Left out as noise: errors from extensions, the cross-origin "Script error."
// with nothing in it, ResizeObserver's loop notices, and anything once the page is being left.
//
// The forwarder lets a sender post five times in ten minutes, feedback and errors together, so errors
// go at most once per page per ten minutes, the first batch a few seconds after the first error (a
// burst arrives as one), never while the feedback sheet is open: a report a person writes goes first.
//
// The pure parts (frames, noise, the batch) take no DOM, so tests/capture.test.mjs runs them in Node.

export type Frame = { file: string; fn?: string; line?: number; col?: number };
export type Caught = { type: 'error' | 'rejection' | 'chunk'; message: string; frames: Frame[] };
type Entry = Caught & { count: number };

export const CAPTURE = {
  /** Distinct errors in one batch, as Dashboard takes them. */
  batch: 20,
  frames: 8,
  message: 300,
  /** The forwarder's and Dashboard's body limit is 16 KB: a batch stays under it. */
  bytes: 15_000,
  /** The first batch waits for the rest of a burst. */
  first: 4_000,
  /** One batch per page per ten minutes. */
  every: 10 * 60_000,
};

const EXTENSION = /^(?:chrome|moz|safari|safari-web|ms-browser)-extension:\/\//;

/**
 * A script's address as a frame keeps it: this page's own scripts by path (no query or hash), any
 * extension's as "extension", any other site's as "other origin".
 */
export function frameFile(url: string, origin: string): string | null {
  if (!url) return null;
  if (EXTENSION.test(url)) return 'extension';
  if (url.startsWith(origin + '/')) return url.slice(origin.length).split(/[?#]/)[0];
  if (/^https?:\/\//.test(url)) return 'other origin';
  return null;
}

// "    at fn (https://h/x.js:1:2)" and "    at https://h/x.js:1:2" (Chrome, Edge), "fn@https://h/x.js:1:2" (Safari, Firefox).
const V8 = /^\s*at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

/** The stack's frames, top first: this page's own scripts by path and function, others reduced. */
export function parseStack(stack: string | undefined, origin: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of String(stack ?? '').split('\n')) {
    const m = line.match(V8) ?? line.match(GECKO);
    if (!m) continue;
    const file = frameFile(m[2].replace(/^async /, ''), origin);
    if (!file) continue;
    if (!file.startsWith('/')) {
      // One line for a run of someone else's frames.
      if (frames.at(-1)?.file !== file) frames.push({ file });
    } else {
      const fn = (m[1] ?? '').replace(/^async /, '').replace(/^new /, '').trim().slice(0, 80);
      frames.push({ file, ...(fn && { fn }), line: Number(m[3]), col: Number(m[4]) });
    }
    if (frames.length >= CAPTURE.frames) break;
  }
  return frames;
}

/** A script that didn't load, in each browser's words: a stale tab after a deploy, mostly. */
const CHUNK = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading (?:CSS )?chunk \S+ failed/i;

/** Classifies what an error or rejection event carried, or null for noise. */
export function caught(kind: 'error' | 'rejection', value: unknown, origin: string, where?: { filename?: string; lineno?: number; colno?: number; message?: string }): Caught | null {
  const error = value instanceof Error ? value : null;
  let message = (error ? `${error.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}` : where?.message || (typeof value === 'string' ? value : value == null ? '' : safeString(value))).trim();
  if (kind === 'rejection' && !error && message && !/^Unhandled/.test(message)) message = `Unhandled rejection: ${message}`;
  if (!message) return null;
  // Someone else's script on this page (an extension, a cross-origin script that tells nothing).
  if (/^Script error\.?$/i.test(message)) return null;
  if (/ResizeObserver loop/i.test(message)) return null;
  if (where?.filename && EXTENSION.test(where.filename)) return null;
  let frames = parseStack(error?.stack, origin);
  if (!frames.length && where?.filename) {
    const file = frameFile(where.filename, origin);
    if (file) frames = [{ file, ...(file.startsWith('/') && { line: where.lineno, col: where.colno }) }];
  }
  if (frames.length && frames.every((f) => f.file === 'extension')) return null;
  return { type: CHUNK.test(message) ? 'chunk' : kind, message: message.slice(0, CAPTURE.message), frames };
}

function safeString(value: unknown) {
  try {
    return typeof value === 'object' ? JSON.stringify(value).slice(0, CAPTURE.message) : String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** The key one page dedupes by: what Dashboard groups by, roughly (it scrubs the message too). */
export const keyOf = (e: Caught) => {
  const top = e.frames.find((f) => f.file.startsWith('/'));
  return `${e.type}\n${e.message}\n${top?.file ?? ''}\n${top?.fn ?? ''}`;
};

/**
 * The errors waiting to go: one entry per key with its count, at most 20, and the body as it's sent,
 * trimmed to stay under the size the forwarder takes (frames first, then the last entries).
 */
export function createBatch() {
  const waiting = new Map<string, Entry>();
  return {
    add(e: Caught) {
      const key = keyOf(e);
      const entry = waiting.get(key);
      if (entry) entry.count++;
      else if (waiting.size < CAPTURE.batch) waiting.set(key, { ...e, count: 1 });
    },
    get size() {
      return waiting.size;
    },
    /** The body to post, and empties the batch. */
    take(context: Record<string, unknown>): string {
      let errors = [...waiting.values()];
      waiting.clear();
      let body = JSON.stringify({ kind: 'errors', ...context, errors });
      if (body.length > CAPTURE.bytes) errors = errors.map((e) => ({ ...e, frames: e.frames.slice(0, 3) }));
      while ((body = JSON.stringify({ kind: 'errors', ...context, errors })).length > CAPTURE.bytes && errors.length > 1) errors = errors.slice(0, -1);
      return body;
    },
  };
}

/** The build the page runs: the hash in its first own module script's name (index-BxY12abc.js), if any. */
export function buildOf(scripts: string[], origin: string): string | null {
  for (const src of scripts) {
    const file = frameFile(src, origin);
    const hash = file?.match(/-([\w-]{8})\.m?js$/)?.[1];
    if (hash && /[\dA-Z_]/.test(hash)) return hash;
  }
  return null;
}

/**
 * Listens on the page and sends the batches. `context()` gives the page's fields (path, browser…);
 * `held()` is true while the feedback sheet is open or sending, when nothing goes.
 */
export function startCapture({ context, held }: { context: () => Record<string, unknown>; held: () => boolean }) {
  const origin = location.origin;
  const batch = createBatch();
  let leaving = false;
  let lastSent = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const version = buildOf(
    [...document.querySelectorAll<HTMLScriptElement>('script[src]')].filter((s) => s.type === 'module').map((s) => s.src),
    origin,
  );

  const schedule = (wait: number) => {
    if (timer === undefined) timer = setTimeout(flush, Math.max(wait, 0));
  };

  function flush(keepalive = false) {
    timer = undefined;
    if (!batch.size || leaving) return;
    const due = lastSent + CAPTURE.every - performance.now();
    if (due > 0 || held()) {
      // Not now: the next ten minutes are taken, or a person is writing feedback.
      if (!keepalive) schedule(due > 0 ? due : 5_000);
      return;
    }
    lastSent = performance.now();
    const body = batch.take({
      ...context(),
      online: navigator.onLine,
      openFor: Math.round(performance.now() / 1000) * 1000,
      ...(version && { version }),
    });
    fetch('/_f', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', keepalive, body }).catch(() => {});
  }

  function add(e: Caught | null) {
    if (!e || leaving) return;
    batch.add(e);
    schedule(lastSent === -Infinity ? CAPTURE.first : lastSent + CAPTURE.every - performance.now());
  }

  addEventListener('error', (event: Event) => {
    if (event instanceof ErrorEvent) {
      add(caught('error', event.error, origin, event));
      return;
    }
    // A script or stylesheet of the page's own that didn't load (capture phase: these don't bubble).
    const target = event.target as HTMLScriptElement | HTMLLinkElement | null;
    const url = target instanceof HTMLScriptElement ? target.src : target instanceof HTMLLinkElement && /stylesheet|modulepreload/.test(target.rel) ? target.href : '';
    const file = url ? frameFile(url, origin) : null;
    if (file?.startsWith('/') && file !== '/_f.js' && file !== '/_e.js') add({ type: 'chunk', message: `${target instanceof HTMLScriptElement ? 'Script' : 'Stylesheet'} didn't load: ${file}`, frames: [] });
  }, true);
  // Vite's own word for a chunk that didn't load (its preload helper, in every app here). WebKit fires no
  // unhandledrejection for a failed import(), so this is the one that sees a stale tab in Safari; where
  // the rejection comes too, the same error counts once.
  const reported = new WeakSet<object>();
  addEventListener('vite:preloadError', (event) => {
    const error = (event as Event & { payload?: unknown }).payload;
    if (error && typeof error === 'object') reported.add(error);
    const seen = caught('rejection', error, origin);
    if (seen) add({ ...seen, type: 'chunk' });
  });
  addEventListener('unhandledrejection', (event) => {
    if (event.reason && typeof event.reason === 'object' && reported.has(event.reason)) return;
    add(caught('rejection', event.reason, origin));
  });
  // Errors while the page goes away are the browser tearing it down, not a bug; what was caught before goes now.
  addEventListener('pagehide', () => {
    flush(true);
    leaving = true;
  });
  addEventListener('pageshow', (event) => {
    if (event.persisted) leaving = false;
  });
}
