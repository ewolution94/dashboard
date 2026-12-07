// The apps' deploys, from Census (plans/error-inbox.md, Phase 3): Census records every one Watchtower
// reports, with the release notes it quoted on Telegram, and answers `GET /v1/deploys?since=<ms>` on
// its internal port (`census:4901` on the `ewolution` network, never published). The Errors page puts
// each deploy beside the errors that began after it.
//
// Read every five minutes and kept in memory. Without Census (a local run, Census down), the list is
// what it last was, or empty: the Errors page then shows no deploys, and nothing else changes.

const EVERY_MS = 5 * 60_000;
const KEEP_DAYS = 30;

/**
 * @param {{ url?: string, fetcher?: typeof fetch, now?: () => Date, log?: (line: string) => void, fixture?: () => any[] }} options
 *   url: Census's internal port, e.g. http://census:4901 (empty: none); fixture: a stand-in list (`npm run mock`)
 */
export function createDeploys({ url = '', fetcher = fetch, now = () => new Date(), log = console.warn, fixture } = {}) {
  let list = [];
  let read = 0;
  let failing = false;
  let reading = null;

  /** One deploy as the page uses it: the app's slug (Census's site), when, whether it went through, its notes. */
  function clean(d) {
    if (!d || typeof d !== 'object' || typeof d.site !== 'string' || !Number.isFinite(d.ts)) return null;
    const notes = Array.isArray(d.notes) ? d.notes.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim().slice(0, 300)).slice(0, 10) : [];
    return { app: d.site, at: new Date(d.ts).toISOString(), ok: d.ok !== false && d.ok !== 0, notes };
  }

  async function refresh() {
    if (!url) return;
    const since = now().getTime() - KEEP_DAYS * 24 * 3600_000;
    try {
      const res = await fetcher(`${url.replace(/\/$/, '')}/v1/deploys?since=${since}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`Census answered ${res.status}`);
      const body = await res.json();
      list = (Array.isArray(body?.deploys) ? body.deploys : []).map(clean).filter(Boolean).sort((a, b) => (a.at < b.at ? 1 : -1));
      read = now().getTime();
      if (failing) log('deploys: Census answers again');
      failing = false;
    } catch (error) {
      if (!failing) log(`deploys: no list from Census (${error.message}); the Errors page shows none until it answers`);
      failing = true;
      read = now().getTime();
    }
  }

  return {
    /** The deploys of the last 30 days, newest first; reads Census again when the list is five minutes old. */
    async list() {
      if (fixture) return fixture();
      if (now().getTime() - read > EVERY_MS) await (reading ??= refresh().finally(() => (reading = null)));
      return list;
    },
  };
}
