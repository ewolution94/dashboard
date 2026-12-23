// What's new's notes (plans/whats-new.md, Phase 4): the release notes the landing's What's new page
// shows (ewolution.cloud/changes/), with the owner's corrections. Census keeps both, the notes and
// the corrections, and applies them where the public list leaves it, so a bug here can never let a
// private app's note out: `GET /v1/notes` and `PUT /v1/notes` on its internal port (`census:4901`
// on the `ewolution` network, never published; the landing relays only /_changes).
//
// Nothing is kept here: the page reads Census each time it opens, and a correction goes straight
// through. Census down: the page says so, and What's new keeps what it had.

const MAX_NOTE = 300;

/**
 * @param {{ url?: string, fetcher?: typeof fetch, fixture?: { list(): any[], fix(change: any): any } }} options
 *   url: Census's internal port, e.g. http://census:4901 (empty: none); fixture: a stand-in (`npm run mock`)
 */
export function createNotes({ url = '', fetcher = fetch, fixture } = {}) {
  const base = url.replace(/\/$/, '');

  async function census(init) {
    const res = await fetcher(`${base}/v1/notes`, { ...init, signal: AbortSignal.timeout(5000) });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  return {
    /** Every public note, hidden ones too, newest first. */
    async list() {
      if (fixture) return { ok: true, notes: fixture.list() };
      if (!base) return { ok: false, status: 503, error: 'no-census' };
      try {
        const { status, body } = await census({ headers: { accept: 'application/json' } });
        if (status !== 200 || !Array.isArray(body?.notes)) return { ok: false, status: 502, error: 'census' };
        return { ok: true, notes: body.notes };
      } catch {
        return { ok: false, status: 502, error: 'census' };
      }
    },

    /** Hides, shows, rewords or restores one note: `{ deploy, note, hidden?, text? }` (text null: as shipped). */
    async fix(change) {
      const { deploy, note, hidden, text } = change ?? {};
      if (!Number.isInteger(deploy) || typeof note !== 'string' || !note) return { ok: false, status: 400, error: 'bad-note' };
      if (hidden !== undefined && typeof hidden !== 'boolean') return { ok: false, status: 400, error: 'bad-hidden' };
      if (text !== undefined && text !== null && typeof text !== 'string') return { ok: false, status: 400, error: 'bad-text' };
      if (typeof text === 'string' && text.trim().length > MAX_NOTE) return { ok: false, status: 400, error: 'too-long' };
      const body = { deploy, note, ...(hidden !== undefined && { hidden }), ...(text !== undefined && { text }) };
      if (fixture) {
        const saved = fixture.fix(body);
        return saved ? { ok: true, note: saved } : { ok: false, status: 404, error: 'no-such-note' };
      }
      if (!base) return { ok: false, status: 503, error: 'no-census' };
      try {
        const { status, body: answer } = await census({ method: 'PUT', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
        if (status === 200 && answer?.note) return { ok: true, note: answer.note };
        if (status === 404) return { ok: false, status: 404, error: 'no-such-note' };
        if (status === 400) return { ok: false, status: 400, error: typeof answer?.error === 'string' ? answer.error : 'bad-note' };
        return { ok: false, status: 502, error: 'census' };
      } catch {
        return { ok: false, status: 502, error: 'census' };
      }
    },
  };
}

/** A stand-in for Census in `npm run mock`: a few notes, corrected in memory as Census would. */
export function notesFixture(now = Date.now()) {
  const H = 3600_000;
  let notes = [
    ['clinch', 'Clinch', 2 * H, 'Opening a team’s row in the standings no longer stretches the division card next to it.'],
    ['clinch', 'Clinch', 2 * H, 'Team logos in the standings sit in the middle of their rows again.'],
    ['clinch', 'Clinch', 26 * H, 'A Stats tab shows each team’s leaders and ranks.'],
    ['clinch', 'Clinch', 26 * H, 'Tabs can be reordered by dragging them.'],
    ['axioma', 'Axioma', 30 * H, 'Cards for sale get a Photos button that lays their photos out as one picture with name and price for the sales post.'],
    ['wichtle', 'Wichtle', 52 * H, 'The organiser says whether gifts come secretly or with a name, and the opened door says what to do.'],
    ['stichle', 'Stichle', 76 * H, 'Cards drop back with a tap outside the hand.'],
    ['fundus', 'Fundus', 100 * H, 'Tap tempo counts the beats you tap and shows the tempo as you go.'],
  ].map(([site, label, ago, note], i) => ({ deploy: 100 - Math.floor(i / 2), note, site, label, at: now - ago, hidden: false, text: null }));
  notes[5] = { ...notes[5], hidden: true };
  notes[6] = { ...notes[6], text: 'Cards drop back to your hand with a tap beside it.' };
  return {
    list: () => notes,
    fix({ deploy, note, hidden, text }) {
      const was = notes.find((n) => n.deploy === deploy && n.note === note);
      if (!was) return null;
      let next = text === undefined ? was.text : text === null ? null : text.trim().replace(/\s+/g, ' ');
      if (!next || next === note) next = null;
      const saved = { ...was, hidden: hidden ?? was.hidden, text: next };
      notes = notes.map((n) => (n === was ? saved : n));
      return saved;
    },
  };
}
