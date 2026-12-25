// This device's preferences (the theme lives in theme.svelte.ts, which boot.js mirrors before first
// paint), and what's open right now.

export type Language = 'system' | 'en' | 'de';

interface Prefs {
  language: Language;
}

const KEY = 'dashboard:prefs';
const DEFAULTS: Prefs = { language: 'system' };

function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { language: ['system', 'en', 'de'].includes(saved?.language) ? saved.language : DEFAULTS.language };
  } catch {
    return { ...DEFAULTS };
  }
}

export const prefs = $state<Prefs>(load());

/** What's open: the settings sheet. */
export const ui = $state({ settings: false });

$effect.root(() => {
  $effect(() => {
    const snapshot = JSON.stringify(prefs);
    try {
      localStorage.setItem(KEY, snapshot);
    } catch {}
  });
});
