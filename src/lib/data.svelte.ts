// Dashboard's state in the page, and every change on its way to the server.
//
// A control answers the tap, never the server's echo (learnings/ui-preferences.md): a change shows at
// once as pending, goes out one request per setting at a time (a second change while the first is on
// its way waits and goes next, only the latest kept), and the server's state takes over when it
// answers. A refusal puts the server's value back and says why.

import { toast } from '../../vendor/ewo/elements/toaster.js';
import type { Json } from '../../vendor/ewo/elements/config-core.js';
import { ApiError, forgetApp, getState, putCoffee, putCoffeePage, putErrorReports, putFeedbackButton, putRowText, putValue, revert as postRevert, type Revision, type State } from './api.ts';
import { SignedOut } from './session.ts';
import type { Row, RowLang } from '../../widget/row-texts.ts';
import { t } from './i18n/index.svelte.ts';

const id = (scope: string, key: string) => `${scope}\u0000${key}`;
const REFRESH = 30_000;

class Data {
  state = $state.raw<State | null>(null);
  failed = $state(false);
  /** Out of reach although the page has something to show, which is from `asOf`. */
  away = $state(false);
  asOf = $state(0);
  /** Changes not yet confirmed: what the controls show meanwhile. null: back to built-in. */
  pending = $state<Record<string, Json | null>>({});
  /** The newest revision this page knows of: lists of revisions reload when it moves. */
  rev = $derived(this.state?.rev ?? 0);
  #queued = new Map<string, Json | null>();
  #sending = new Set<string>();
  /** What each setting's changes come to: whether the last of them was saved. */
  #outcome = new Map<string, Promise<boolean>>();
  /** Counts the changes: a state asked for before one of them no longer says how things are. */
  #changes = 0;
  #loading: Promise<void> | null = null;

  constructor() {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.refresh());
    setInterval(() => document.visibilityState === 'visible' && this.refresh(), REFRESH);
  }

  load(): Promise<void> {
    const ask = async (): Promise<void> => {
      const at = this.#changes;
      const state = await getState();
      if (at !== this.#changes) return ask();
      this.state = state;
      this.failed = this.away = false;
      this.asOf = Date.now();
    };
    this.#loading ??= ask()
      .catch((error) => {
        this.failed = true;
        this.away = !(error instanceof SignedOut); // that one leads to the login by itself
      })
      .finally(() => {
        this.#loading = null;
      });
    return this.#loading;
  }

  /** A quiet reload, skipped while a change is on its way (it would show the old value for a moment). */
  refresh() {
    if (!this.#sending.size) void this.load();
  }

  /** The value set here for a setting, pending change included; undefined when nothing is set. */
  value(scope: string, key: string): Json | undefined {
    const k = id(scope, key);
    if (k in this.pending) return this.pending[k] ?? undefined;
    return this.state?.values[scope]?.[key];
  }

  /** Every value set here for a scope, pending changes included. */
  values(scope: string): Record<string, Json> {
    const out = { ...(this.state?.values[scope] ?? {}) };
    for (const [k, v] of Object.entries(this.pending)) {
      const [s, key] = k.split('\u0000');
      if (s !== scope) continue;
      if (v === null) delete out[key];
      else out[key] = v;
    }
    return out;
  }

  isPending = (scope: string, key: string) => id(scope, key) in this.pending;

  /** Change a setting (null: back to built-in). Shows at once, saves in the background; says whether it was saved. */
  set(scope: string, key: string, value: Json | null): Promise<boolean> {
    const k = id(scope, key);
    this.pending[k] = value;
    this.#queued.set(k, value);
    let outcome = this.#outcome.get(k);
    if (!outcome) this.#outcome.set(k, (outcome = this.#send(scope, key)));
    return outcome;
  }

  async #send(scope: string, key: string): Promise<boolean> {
    const k = id(scope, key);
    let saved = true;
    this.#sending.add(k);
    try {
      while (this.#queued.has(k)) {
        const value = this.#queued.get(k)!;
        this.#queued.delete(k);
        const since = this.state?.revs[scope]?.[key] ?? 0;
        try {
          const { revision } = await putValue(scope, key, value, since);
          if (revision) this.#apply(revision);
          saved = true;
        } catch (error) {
          saved = false;
          this.#changes++; // a lost answer may have been a yes: ask how things are, from now on
          this.#queued.delete(k);
          this.#refused(error);
          await this.load();
        }
      }
    } finally {
      this.#sending.delete(k);
      this.#outcome.delete(k);
      // Changed again while the page was asking how things are: that one goes out now.
      if (this.#queued.has(k)) this.#outcome.set(k, this.#send(scope, key));
      else delete this.pending[k];
    }
    return this.#outcome.get(k) ?? saved;
  }

  #reverting = false;
  /** One at a time: the row a second press meets may be another by then. */
  async revert(revision: Revision) {
    if (this.#reverting) return;
    this.#reverting = true;
    try {
      const { revision: made } = await postRevert(revision.id);
      if (made) this.#apply(made);
      else toast(t('toast.alreadyBack'));
    } catch (error) {
      this.#refused(error);
      await this.load();
    } finally {
      this.#reverting = false;
    }
  }

  /** Shows or hides the feedback button in an app: at once here, then on the server. */
  async setFeedbackButton(slug: string, show: boolean) {
    const state = this.state;
    if (!state) return;
    const off = new Set(state.feedbackOff ?? []);
    if (show) off.delete(slug);
    else off.add(slug);
    this.state = { ...state, feedbackOff: [...off].sort() };
    const k = `feedback-button\u0000${slug}`;
    this.#start(k);
    try {
      await putFeedbackButton(slug, show);
    } catch (error) {
      this.#refused(error);
      await this.load();
    } finally {
      this.#done(k);
    }
  }

  /** The coffee row in an app: at once here, put back if refused. */
  async setCoffee(slug: string, show: boolean) {
    const state = this.state;
    if (!state?.coffee) return;
    const on = new Set(state.coffee.on);
    if (show) on.add(slug);
    else on.delete(slug);
    this.state = { ...state, coffee: { ...state.coffee, on: [...on].sort() } };
    const k = `coffee\u0000${slug}`;
    this.#start(k);
    try {
      await putCoffee(slug, show);
    } catch (error) {
      this.#refused(error);
      await this.load();
    } finally {
      this.#done(k);
    }
  }

  /** The page the coffee row leads to. False when the server won't take the address. */
  async setCoffeePage(url: string) {
    const k = 'coffee-page';
    this.#start(k);
    try {
      const saved = await putCoffeePage(url);
      if (this.state?.coffee) this.state = { ...this.state, coffee: { ...this.state.coffee, url: saved.url } };
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'bad-url') return false;
      this.#refused(error);
      return true;
    } finally {
      this.#done(k);
    }
  }

  /** What a row says in one language, '' for the default; shown at once, put back if refused. */
  async setRowText(row: Row, lang: RowLang, text: string) {
    const state = this.state;
    if (!state) return;
    const show = (value: string) => (this.state = { ...this.state!, texts: { ...this.state!.texts, [row]: { ...this.state!.texts?.[row], [lang]: value || undefined } } });
    show(text);
    const k = `text\u0000${row}\u0000${lang}`;
    this.#start(k);
    try {
      show((await putRowText(row, lang, text)).text);
    } catch (error) {
      this.#refused(error);
      await this.load();
    } finally {
      this.#done(k);
    }
  }

  /** Error reports on or off in an app with the feedback script; shown at once, put back if refused. */
  async setErrorReports(slug: string, on: boolean) {
    const state = this.state;
    if (!state) return;
    const list = new Set(state.errorsOn ?? []);
    if (on) list.add(slug);
    else list.delete(slug);
    this.state = { ...state, errorsOn: [...list] };
    const k = `error-reports\u0000${slug}`;
    this.#start(k);
    try {
      await putErrorReports(slug, on);
    } catch (error) {
      this.#refused(error);
      await this.load();
    } finally {
      this.#done(k);
    }
  }

  /** Forgets an app that's no longer there. `gone` runs once it's gone, before the reload. */
  async forget(slug: string, name: string, gone: () => void) {
    try {
      await forgetApp(slug);
      gone();
      toast(t('toast.forgot', { name }));
    } catch (error) {
      this.#refused(error);
    }
    await this.load();
  }

  /** A change that shows before the server has it: on until `done`, and no older state covers it. */
  #start(k: string) {
    this.#sending.add(k);
    this.#changes++;
  }

  #done(k: string) {
    this.#sending.delete(k);
    this.#changes++;
  }

  #refused(error: unknown) {
    if (error instanceof SignedOut) return;
    const code = error instanceof ApiError ? error.code : 'offline';
    const known: Record<string, Parameters<typeof t>[0]> = {
      changed: 'toast.changed',
      invalid: 'toast.invalid',
      fixed: 'toast.fixed',
      'unknown-key': 'toast.unknownKey',
      'unknown-app': 'toast.unknownKey',
      'no-longer-fits': 'toast.noLongerFits',
      offline: 'toast.offline',
      running: 'toast.stillRunning',
      starting: 'toast.justStarted',
      'has-values': 'toast.hasValues',
      listed: 'toast.listed',
      unsupported: 'toast.noButton',
      'no-coffee-page': 'toast.noCoffeePage',
    };
    toast(t(known[code] ?? 'toast.failed'), { tone: 'bad' });
  }

  /** A revision the server made: its value into the state, without a round trip. */
  #apply(revision: Revision) {
    this.#changes++;
    const state = this.state;
    if (!state) return;
    const values = { ...state.values, [revision.scope]: { ...(state.values[revision.scope] ?? {}) } };
    const revs = { ...state.revs, [revision.scope]: { ...(state.revs[revision.scope] ?? {}) } };
    // Back to built-in leaves no value on the server, so its revision there is 0 again (the next
    // change's `since`), as a reload would say.
    if (revision.after === null) {
      delete values[revision.scope][revision.key];
      delete revs[revision.scope][revision.key];
    } else {
      values[revision.scope][revision.key] = revision.after;
      revs[revision.scope][revision.key] = revision.id;
    }
    this.state = { ...state, values, revs, rev: Math.max(state.rev, revision.id) };
  }
}

export const data = new Data();
