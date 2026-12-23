// The owner's own words for the Feedback and the Coffee row in the apps' settings, English and German
// (plans/feedback.md in the workspace). Only what differs from the widget's own text
// (widget/row-texts.ts) is kept: a row and language without one here says the default. They go out in
// the script every app relays (`withHosts`, server/feedback.mjs), so a change shows in every app on its
// next page load, without a release.

export const ROWS = ['feedback', 'coffee'];
const LANGS = ['en', 'de'];
export const MAX_TEXT = 120;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS row_texts (
    row TEXT NOT NULL,               -- feedback, coffee
    lang TEXT NOT NULL,              -- en, de
    text TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (row, lang)
  );
`;

/** One line of plain text; null when it can't be one. */
export function cleanText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return text.length <= MAX_TEXT ? text : null;
}

export function createTexts(db, { now = () => new Date(), log = console.log } = {}) {
  db.exec(SCHEMA);
  const q = {
    all: db.prepare('SELECT row, lang, text FROM row_texts ORDER BY row, lang'),
    put: db.prepare('INSERT INTO row_texts (row, lang, text, at) VALUES (?, ?, ?, ?) ON CONFLICT (row, lang) DO UPDATE SET text = excluded.text, at = excluded.at'),
    drop: db.prepare('DELETE FROM row_texts WHERE row = ? AND lang = ?'),
  };
  /** The owner's words by row and language; a row without any is left out. */
  const state = () => {
    const out = {};
    for (const { row, lang, text } of q.all.all()) (out[row] ??= {})[lang] = text;
    return out;
  };
  return {
    state,

    /** A row's words in one language; '' goes back to the default. */
    set(row, lang, value) {
      if (!ROWS.includes(row)) return { ok: false, status: 404, error: 'not-found' };
      if (!LANGS.includes(lang)) return { ok: false, status: 400, error: 'bad-lang' };
      const text = cleanText(value);
      if (text === null) return { ok: false, status: 400, error: 'bad-text' };
      if (text) q.put.run(row, lang, text, now().toISOString());
      else q.drop.run(row, lang);
      log(`texts: ${row} in ${lang} ${text ? 'changed' : 'back to the default'}`);
      return { ok: true, text };
    },
  };
}
