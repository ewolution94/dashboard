// What reaches the owner on Telegram, through Census, which holds the bot (its internal port, never
// published: `POST /v1/alerts/errors` and `/v1/alerts/feedback`, server/src/error-alerts.ts and
// feedback-alerts.ts there). Two kinds, both the user's choice of 2026-12-17:
//
//   - **Feedback**: one message per bug report or idea, as it comes in. Few a week, and someone is
//     waiting for an answer.
//   - **Errors**: one message in the evening with the day's news, however many apps and groups —
//     every group that became new or came back, and for each the deploy it began after, where there
//     was one. A broken page can bring dozens of groups in a minute; a summary a day is what the user
//     wants to read, and the Errors page has the rest at any time.
//
// Census down, or Telegram not set up there (503): one line in the log, nothing retried and nothing
// queued for later. Everything in these messages is already in Dashboard, which is where the owner
// acts on it; a lost message loses nothing.

const TIMEOUT_MS = 10_000;

/**
 * @param {{
 *   url?: string,
 *   digest?: (since: string) => { site: string, groups: object[] }[],
 *   fetcher?: typeof fetch,
 *   log?: (line: string) => void,
 * }} options
 *   url: Census's internal port (empty: nothing is sent); digest: the day's groups by app (errors.digest)
 */
export function createAlerts({ url = '', digest = () => [], fetcher = fetch, log = console.warn } = {}) {
  const base = url.replace(/\/$/, '');
  let failing = false;

  async function post(path, body, what) {
    if (!base) return { sent: 0 };
    try {
      const res = await fetcher(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Census answered ${res.status}`);
      if (failing) log('alerts: Census takes them again');
      failing = false;
      return { sent: 1 };
    } catch (error) {
      if (!failing) log(`alerts: ${what} not sent to Census (${error.message}); Dashboard still has it`);
      failing = true;
      return { sent: 0 };
    }
  }

  return {
    /** One bug report or idea, as feedback.mjs stored it. */
    report(app, { kind, text, contact = null } = {}) {
      return post('/v1/alerts/feedback', { site: app, kind, text, contact }, 'feedback');
    },

    /** The day's errors as one message; nothing goes out on a day with no news. */
    async sendDigest(since) {
      let apps;
      try {
        apps = digest(since);
      } catch (error) {
        log(`alerts: the day's errors couldn't be read (${error.message})`);
        return { sent: 0 };
      }
      if (!apps.length) return { sent: 0 };
      return post('/v1/alerts/errors', { apps }, "the day's errors");
    },
  };
}
