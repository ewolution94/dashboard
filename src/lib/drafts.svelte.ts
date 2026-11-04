// Changes to a wall kept in this page until they're applied (the user's call, 2026-11-04): arranging
// takes many drags, so the app gets the result when the owner says Apply, as one change in the
// history, not one per drop. A draft holds while moving between Dashboard's pages (the sidebar marks
// it); leaving or reloading the page with one asks first.

import type { Json } from '../../vendor/ewo/elements/config-core.js';
import { data } from './data.svelte.ts';

export interface Draft {
  /** What Apply saves: null is back to built-in. */
  value: Json | null;
  /** The values before each change, and after each undo: undo and redo step through them. */
  past: (Json | null)[];
  future: (Json | null)[];
  /** The saved value when the draft began: when it moves, it was changed elsewhere meanwhile. */
  base: Json | null;
}

const id = (scope: string, key: string) => `${scope}\u0000${key}`;
/** A value as text, its keys in order: a tile dragged back to its spot is no change. */
const canon = (value: unknown) =>
  JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

class Drafts {
  #all = $state.raw<Record<string, Draft>>({});

  constructor() {
    if (typeof window === 'undefined') return;
    addEventListener('beforeunload', (event) => {
      if (Object.keys(this.#all).some((k) => this.#changed(k))) event.preventDefault();
    });
  }

  #saved = (k: string) => {
    const [scope, key] = k.split('\u0000');
    return data.value(scope, key) ?? null;
  };

  #changed = (k: string) => k in this.#all && canon(this.#all[k].value) !== canon(this.#saved(k));

  #put(k: string, draft: Draft | null) {
    const all = { ...this.#all };
    if (draft && (draft.past.length || draft.future.length)) all[k] = draft;
    else delete all[k];
    this.#all = all;
  }

  of = (scope: string, key: string): Draft | undefined => this.#all[id(scope, key)];

  /** What an editor shows: the draft, or the saved value. */
  value(scope: string, key: string): Json | null {
    const k = id(scope, key);
    return k in this.#all ? this.#all[k].value : this.#saved(k);
  }

  /** The draft differs from what's saved: Apply has something to do. */
  changed = (scope: string, key: string) => this.#changed(id(scope, key));

  /** Any of these settings has a draft to apply (a page in the sidebar). */
  waiting = (scope: string, keys: string[]) => keys.some((key) => this.changed(scope, key));

  /** The saved value moved since the draft began: Apply replaces what was changed elsewhere. */
  stale(scope: string, key: string) {
    const draft = this.of(scope, key);
    return !!draft && canon(draft.base) !== canon(this.#saved(id(scope, key)));
  }

  change(scope: string, key: string, next: Json | null) {
    const k = id(scope, key);
    const draft = this.#all[k];
    const now = this.value(scope, key);
    this.#put(k, { value: next, past: [...(draft?.past ?? []), now], future: [], base: draft ? draft.base : now });
  }

  undo(scope: string, key: string) {
    const k = id(scope, key);
    const draft = this.#all[k];
    if (!draft?.past.length) return;
    this.#put(k, { ...draft, value: draft.past.at(-1)!, past: draft.past.slice(0, -1), future: [draft.value, ...draft.future] });
  }

  redo(scope: string, key: string) {
    const k = id(scope, key);
    const draft = this.#all[k];
    if (!draft?.future.length) return;
    this.#put(k, { ...draft, value: draft.future[0], past: [...draft.past, draft.value], future: draft.future.slice(1) });
  }

  apply(scope: string, key: string) {
    const k = id(scope, key);
    if (this.#changed(k)) data.set(scope, key, this.#all[k].value);
    this.#put(k, null);
  }

  discard(scope: string, key: string) {
    this.#put(id(scope, key), null);
  }
}

export const drafts = new Drafts();
