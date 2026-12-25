// Changes to a wall kept in this page until they're applied (the user's call, 2026-11-04): arranging
// takes many drags, so the app gets the result when the owner says Apply, as one change in the
// history, not one per drop. A draft holds while moving between Dashboard's pages (the sidebar marks
// it); leaving or reloading the page with one asks first.
//
// Each draft also has a copy on the server under a random id, so the app can show it before it's
// applied (Atrium opens with ?draft=<id> for the owner, and follows each change a few seconds
// later). The copy is replaced a moment after every change and dropped with Apply or Discard.

import type { Json } from '../../vendor/ewo/elements/config-core.js';
import { dropDraft, putDraft } from './api.ts';
import { data } from './data.svelte.ts';
import { unsaved } from './session.ts';

export interface Draft {
  /** What Apply saves: null is back to built-in. */
  value: Json | null;
  /** The values before each change, and after each undo: undo and redo step through them. */
  past: (Json | null)[];
  future: (Json | null)[];
  /** The saved value when the draft began: when it moves, it was changed elsewhere meanwhile. */
  base: Json | null;
  /** The server's copy, for the app's preview: 128 random bits, base64url. */
  id: string;
}

const id = (scope: string, key: string) => `${scope}\u0000${key}`;
const newId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** How long after a change the server's copy is replaced: one request for a quick run of drops. */
const MIRROR_MS = 250;
/** A value as text, its keys in order: a tile dragged back to its spot is no change. */
const canon = (value: unknown) =>
  JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

class Drafts {
  #all = $state.raw<Record<string, Draft>>({});
  /** The server's copies waiting to be sent, per draft. */
  #timers = new Map<string, number>();

  constructor() {
    if (typeof window === 'undefined') return;
    const waiting = () => Object.keys(this.#all).some((k) => this.#changed(k));
    unsaved.push(waiting);
    addEventListener('beforeunload', (event) => {
      if (waiting()) event.preventDefault();
    });
  }

  #saved = (k: string) => {
    const [scope, key] = k.split('\u0000');
    return data.value(scope, key) ?? null;
  };

  #changed = (k: string) => k in this.#all && canon(this.#all[k].value) !== canon(this.#saved(k));

  #put(k: string, draft: Draft | null) {
    const before = this.#all[k];
    const all = { ...this.#all };
    if (draft && (draft.past.length || draft.future.length)) all[k] = draft;
    else delete all[k];
    this.#all = all;
    if (all[k]) this.#mirror(k, MIRROR_MS);
    else if (before) this.#unmirror(k, before.id);
  }

  /** The server's copy of a draft, `wait` ms from now (a later change in between replaces it). */
  #mirror(k: string, wait: number) {
    clearTimeout(this.#timers.get(k));
    const send = () => {
      this.#timers.delete(k);
      const draft = this.#all[k];
      if (!draft) return;
      const [scope, key] = k.split('\u0000');
      // No copy, no preview: the app says it can't find the draft, and the next change tries again.
      putDraft(draft.id, scope, key, draft.value).catch((error) => console.warn(`draft ${scope}/${key}: ${error.message}`));
    };
    if (wait) this.#timers.set(k, window.setTimeout(send, wait));
    else send();
  }

  #unmirror(k: string, draftId: string) {
    clearTimeout(this.#timers.get(k));
    this.#timers.delete(k);
    dropDraft(draftId).catch(() => {});
  }

  /** Sends the server's copy now if it's waiting: the preview link was just opened. */
  flush(scope: string, key: string) {
    const k = id(scope, key);
    if (this.#timers.has(k)) this.#mirror(k, 0);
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
    this.#put(k, { value: next, past: [...(draft?.past ?? []), now], future: [], base: draft ? draft.base : now, id: draft?.id ?? newId() });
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

  /** The draft goes once the server has it: refused (offline, changed elsewhere), it's all still here. */
  async apply(scope: string, key: string) {
    const k = id(scope, key);
    const draft = this.#all[k];
    if (draft && this.#changed(k) && !(await data.set(scope, key, draft.value))) return;
    if (this.#all[k] === draft) this.#put(k, null);
    // Arranged further meanwhile: what was applied is what it now differs from.
    else if (draft && this.#all[k]?.id === draft.id) this.#all = { ...this.#all, [k]: { ...this.#all[k], base: draft.value } };
  }

  discard(scope: string, key: string) {
    this.#put(id(scope, key), null);
  }
}

export const drafts = new Drafts();
