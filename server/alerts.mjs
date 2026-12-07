// The Telegram ping for errors (plans/error-inbox.md, Phase 5): a group that a batch made new or
// brought back (regressed) is handed to Census, which sends it on Telegram when the app was deployed
// within the hour before (Census holds the deploys and the bot; `POST /v1/alerts/errors` on its
// internal port). Everything else waits in the sidebar count, and Ignored never pings.
//
// A broken deploy brings several groups within a minute or two, so each app's groups wait two minutes
// and go as one; by then each is read again, so its count is current and one set to Ignored or Fixed
// meanwhile stays out. Census down: one line in the log, nothing retried; the Errors page has it all.

const WAIT_MS = 2 * 60_000;
const MAX_GROUPS = 20;

/**
 * @param {{ url?: string, group: (id: number) => any, fetcher?: typeof fetch, waitMs?: number, log?: (line: string) => void, timer?: typeof setTimeout }} options
 *   url: Census's internal port (empty: no pings); group: the group as it is now (errors.group)
 */
export function createAlerts({ url = '', group, fetcher = fetch, waitMs = WAIT_MS, log = console.warn, timer = setTimeout } = {}) {
  /** app → the groups waiting, by id (a group new and then regressed in one wait goes once). */
  const waiting = new Map();
  let failing = false;

  async function flush(app) {
    const items = waiting.get(app);
    waiting.delete(app);
    if (!items) return;
    const groups = [...items.values()]
      .flatMap(({ id, status, at }) => {
        const now = group(id);
        // Still what it was when it pinged: not seen, fixed or ignored in the meantime.
        if (!now || (now.status !== 'new' && now.status !== 'regressed')) return [];
        return [{ status: now.status === 'regressed' ? 'regressed' : status, message: now.message, count: now.count, at }];
      })
      .slice(0, MAX_GROUPS);
    if (!groups.length) return;
    try {
      const res = await fetcher(`${url.replace(/\/$/, '')}/v1/alerts/errors`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ site: app, groups }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Census answered ${res.status}`);
      if (failing) log('alerts: Census takes them again');
      failing = false;
    } catch (error) {
      if (!failing) log(`alerts: not sent to Census (${error.message}); the Errors page still has them`);
      failing = true;
    }
  }

  return {
    /** From errors.mjs's onAlert: a group of `app` became new or regressed at `at`. */
    add(app, { id, status, at }) {
      if (!url) return;
      let items = waiting.get(app);
      if (!items) {
        waiting.set(app, (items = new Map()));
        const handle = timer(() => void flush(app), waitMs);
        handle?.unref?.();
      }
      if (!items.has(id)) items.set(id, { id, status, at });
    },
    /** Sends what waits now (tests; a clean shutdown could too). */
    async flushAll() {
      await Promise.all([...waiting.keys()].map(flush));
    },
  };
}
