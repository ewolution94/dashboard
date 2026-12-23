// The update notice (plans/update-notices.md in the workspace): a banner or a dialog that tells an
// app's visitors about an update, once. The owner writes it on Dashboard's What's new page, and
// Dashboard's server puts it into this script under the app's host (server/notices.mjs).
//
// Whether to show it is decided here, on the device, and nothing is sent anywhere. One number in
// localStorage, `ewo-notice`, says up to when this device is told: a notice that went out later is
// news. A first visit sets it to now, so somebody new to the app is never told what changed in it.
//
// It waits until the page is calm: loaded, on screen, past its splash, no dialog open, nobody typing (an empty
// field that has the cursor on a desktop is fine).
// A game mustn't be interrupted: where the catalogue says `"notices": "start"` it shows on the app's
// start page only (every room and solo game has a path or a hash of its own), and any app can hold it back with
// `data-notice-wait` on <html> (Randomiser while it draws). A banner that is up when that begins goes
// at once, and comes back at the next calm moment unless it had been read.
// Its button fires `ewo-notice-open` on the document ({ href }, cancelable); an app that routes in the
// page takes it, any other loads the address.

import { EwoElement, css, define, onPageLanguage, pageLanguage, reducedMotion } from '../vendor/ewo/elements/base.js';
import '../vendor/ewo/elements/sheet.js';
import type { EwoSheet } from '../vendor/ewo/elements/sheet.js';

interface Words {
  en: string;
  de?: string;
}
export interface Notice {
  /** When it went out, ms. */
  at: number;
  style: 'banner' | 'dialog';
  title: Words;
  /** One text, or (several release notes at once) a short list of lines. */
  body?: Words;
  lines?: Words[];
  /** A path in the app. */
  href?: string;
  /** Only on the app's start page: a game's. */
  start?: true;
}

const KEY = 'ewo-notice';
const LIVE_MS = 30 * 24 * 3600_000;
/** How long the page has to be calm first, and how long a banner has to be on screen to count as read. */
const CALM_MS = 1200;
const READ_MS = 5000;

/** Whether this notice is news here; `told` is the device's number. */
export const isNews = (notice: Notice | null | undefined, told: number, now: number) => !!notice && notice.at > told && now - notice.at < LIVE_MS;

/**
 * The device's number on this visit. Without one it's either new to the app, or was here before there
 * were notices: then the app's service worker already answered this page load, which it can't on a
 * first visit.
 */
export function toldUntil(stored: string | null, returning: boolean, now: number): number {
  const n = Number(stored);
  if (stored !== null && Number.isFinite(n) && n >= 0) return n;
  return returning ? 0 : now;
}

const LABELS = {
  en: { look: 'Take a look', ok: 'Got it', region: 'What’s new' },
  de: { look: 'Ansehen', ok: 'Alles klar', region: 'Neu' },
};

const styles = css`
  :host { display: contents; }
  [hidden] { display: none !important; }
  .banner {
    /* Above the app, below its splash screen. */
    position: fixed; z-index: 2147482000; box-sizing: border-box;
    left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right));
    bottom: max(12px, env(safe-area-inset-bottom)); width: auto; max-width: 460px; margin-inline: auto;
    display: grid; gap: 4px; padding: 14px 16px 10px;
    color: var(--ewo-fg, CanvasText); background: var(--ewo-bg-raised, Canvas);
    border: 1px solid var(--ewo-line-strong, currentColor); border-radius: var(--ewo-r-lg, 16px);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.14), 0 14px 40px rgb(0 0 0 / 0.3);
    /* A swipe puts it away, so the page doesn't take it for a scroll. */
    touch-action: none; user-select: none; -webkit-user-select: none; cursor: default;
    animation: in 360ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
  @keyframes in { from { opacity: 0; transform: translateY(28px); } }
  .banner.out { opacity: 0; transition: opacity 180ms ease, transform 180ms ease; }
  .banner.back { transition: transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1); }
  .still, .still.out, .still.back { animation: none; transition: none; }
  /* A long word wraps instead of widening the banner, which would push its buttons off the edge. */
  .banner > *, .live { min-width: 0; }
  strong { font-size: 15px; font-weight: 650; line-height: 1.35; text-wrap: balance; overflow-wrap: anywhere; }
  .text { margin: 0; font-size: 14px; line-height: 1.45; color: var(--ewo-fg-2, inherit); text-wrap: pretty; overflow-wrap: anywhere; }
  ul.text { display: grid; gap: 4px; padding: 0; list-style: none; }
  ul.text li { position: relative; padding-left: 16px; }
  ul.text li::before { content: ''; position: absolute; left: 3px; top: 0.62em; width: 5px; height: 5px; border-radius: 50%; background: currentColor; opacity: 0.55; }
  /* A long list scrolls inside the banner; the swipe still works from the title. */
  .banner ul.text { max-height: min(42vh, 260px); overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; }
  .acts { display: flex; justify-content: flex-end; gap: 4px; margin: 4px -6px 0; }
  .btn { min-height: 40px; padding: 0 16px; border-radius: var(--ewo-r-pill, 999px); font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer; touch-action: manipulation; }
  .quiet { color: var(--ewo-fg-2, inherit); }
  @media (hover: hover) and (pointer: fine) { .quiet:hover { background: var(--ewo-fill, transparent); } }
  .primary { background: var(--ewo-invert, CanvasText); color: var(--ewo-invert-ink, Canvas); }
  ewo-sheet .text { font-size: 15px; line-height: 1.5; }
  ewo-sheet ul.text { gap: 8px; }
  .foot { display: flex; justify-content: flex-end; gap: 8px; }
  .foot .btn { min-height: 42px; padding: 0 18px; }
  @media (min-width: 720px) { .banner { left: auto; right: 20px; bottom: 20px; width: 400px; } }
`;

export class EwoNotice extends EwoElement {
  static styles = [styles];

  #notice: Notice | null = null;
  #off?: () => void;
  #banner!: HTMLElement;
  #sheet!: EwoSheet;
  #over = false;

  constructor() {
    super();
    this.root.innerHTML = `
      <section class="banner" part="banner" hidden>
        <div class="live" aria-live="polite"><strong data-w="title"></strong><p class="text" data-w="body"></p><ul class="text" data-w="lines"></ul></div>
        <div class="acts"><button type="button" class="btn quiet" data-a="ok"></button><button type="button" class="btn primary" data-a="look"></button></div>
      </section>
      <ewo-sheet>
        <span slot="heading" data-w="title"></span>
        <p class="text" data-w="body"></p>
        <ul class="text" data-w="lines"></ul>
        <div slot="footer" class="foot"><button type="button" class="btn quiet" data-a="ok"></button><button type="button" class="btn primary" data-a="look"></button></div>
      </ewo-sheet>`;
    this.#banner = this.root.querySelector('.banner')!;
    this.#sheet = this.root.querySelector('ewo-sheet')!;
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-a="ok"]')) b.addEventListener('click', () => this.close());
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-a="look"]')) {
      b.addEventListener('click', () => {
        const href = this.#notice?.href;
        this.close();
        if (href) this.emit('notice-look', { href });
      });
    }
    // The sheet's own events stay in here (see feedback.ts); its `close` is this element's end.
    for (const type of ['cancel', 'close']) this.#sheet.addEventListener(type, (e) => e.stopPropagation());
    this.#sheet.addEventListener('close', () => this.#done());
    this.#banner.addEventListener('keydown', (e) => e.key === 'Escape' && this.close());
    this.#swipe();
  }

  connectedCallback() {
    this.#off = onPageLanguage(() => this.#words());
  }

  disconnectedCallback() {
    this.#off?.();
  }

  show(notice: Notice) {
    this.#notice = notice;
    this.#words();
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-a="look"]')) b.hidden = !notice.href;
    if (notice.style === 'dialog') {
      this.#sheet.open = true;
      return;
    }
    this.#banner.classList.toggle('still', reducedMotion() || /^(reduced|less)$/.test(document.documentElement.dataset.motion ?? ''));
    this.#banner.hidden = false;
  }

  close() {
    if (this.#over || !this.#notice) return;
    if (this.#notice.style === 'dialog') return void this.#sheet.close();
    this.#banner.classList.add('out');
    setTimeout(() => this.#done(), this.#banner.classList.contains('still') ? 0 : 180);
  }

  #done() {
    if (this.#over) return;
    this.#over = true;
    this.emit('notice-done');
    this.remove();
  }

  #words() {
    const lang = pageLanguage();
    const words = LABELS[lang];
    this.#banner.setAttribute('aria-label', words.region);
    for (const node of this.root.querySelectorAll<HTMLElement>('[data-a]')) node.textContent = words[node.dataset.a as 'ok' | 'look'];
    if (!this.#notice) return;
    const { title, body, lines } = this.#notice;
    const say = (w: Words) => w[lang] || w.en;
    this.#sheet.setAttribute('label', say(title));
    for (const node of this.root.querySelectorAll<HTMLElement>('[data-w="title"]')) node.textContent = say(title);
    const list = lines?.length ? lines : null;
    for (const node of this.root.querySelectorAll<HTMLElement>('[data-w="body"]')) {
      node.hidden = !!list;
      node.textContent = list || !body ? '' : say(body);
    }
    for (const node of this.root.querySelectorAll<HTMLElement>('[data-w="lines"]')) {
      node.hidden = !list;
      node.replaceChildren(
        ...(list ?? []).map((w) => {
          const li = document.createElement('li');
          li.textContent = say(w);
          return li;
        }),
      );
    }
  }

  /** The banner follows the finger sideways or down, and goes when it's let go far enough out. */
  #swipe() {
    const el = this.#banner;
    let from: { x: number; y: number; id: number } | null = null;
    let sideways = false;
    let moved = 0;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as Element).closest('button')) return;
      from = { x: e.clientX, y: e.clientY, id: e.pointerId };
      moved = 0;
      el.classList.remove('back');
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!from || e.pointerId !== from.id) return;
      const dx = e.clientX - from.x;
      const dy = Math.max(0, e.clientY - from.y);
      if (!moved && Math.hypot(dx, dy) < 6) return;
      if (!moved) sideways = Math.abs(dx) > dy;
      moved = sideways ? dx : dy;
      el.style.animation = 'none';
      el.style.transform = sideways ? `translateX(${dx}px)` : `translateY(${dy}px)`;
    });
    const end = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      from = null;
      if (e.type === 'pointerup' && Math.abs(moved) > 70) {
        el.style.transform = sideways ? `translateX(${moved > 0 ? 110 : -110}%)` : 'translateY(130%)';
        this.close();
        return;
      }
      el.classList.add('back');
      el.style.transform = '';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
}

define('ewo-notice', EwoNotice);

/** A game is on, or the app is in the middle of something. */
const held = (notice: Notice) => (notice.start && (location.pathname !== '/' || location.hash.length > 1)) || document.documentElement.hasAttribute('data-notice-wait');

/** Nothing on screen that a notice would interrupt. */
function calm() {
  if (document.readyState !== 'complete' || document.visibilityState !== 'visible') return false;
  if (document.documentElement.classList.contains('splash')) return false;
  if (document.querySelector('dialog[open], ewo-sheet[open], ewo-guide[open], [aria-modal="true"], ewo-notice')) return false;
  for (const el of document.querySelectorAll('ewo-feedback')) if ((el as { busy?: boolean }).busy) return false;
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  if (!active?.matches('input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"]), textarea, select, [contenteditable=""], [contenteditable="true"]')) return true;
  // A page may put the cursor in its first field (Fermata's link): empty, and without a keyboard on
  // screen, that isn't somebody typing.
  return active instanceof HTMLInputElement && !active.value && matchMedia('(pointer: fine)').matches;
}

/** Shows the app's live notice when this device should be told; `notice` null: none out, only a first visit noted. */
export function startNotices(notice: Notice | null) {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const tell = (until: number) => localStorage.setItem(KEY, String(until));
  const read = () => localStorage.getItem(KEY);
  let told: number;
  try {
    const stored = read();
    told = toldUntil(stored, (nav?.workerStart ?? 0) > 0, Date.now());
    // Written before anything shows: where nothing can be kept, a notice would come back every time.
    if (stored === null) tell(told);
  } catch {
    return;
  }
  if (!notice || !isNews(notice, told, Date.now())) return;

  const wait = () => {
    let since = 0;
    const timer = setInterval(() => {
      if (held(notice) || !calm()) return void (since = 0);
      since ||= Date.now();
      if (Date.now() - since < CALM_MS) return;
      clearInterval(timer);
      // Another tab may have shown it meanwhile.
      if (!isNews(notice, Number(read()), Date.now())) return;
      const el = document.createElement('ewo-notice') as EwoNotice;
      const seen = () => {
        if (Number(read()) < notice.at) tell(notice.at);
      };
      el.addEventListener('notice-done', seen);
      el.addEventListener('notice-look', (e) => {
        const { href } = (e as CustomEvent<{ href: string }>).detail;
        if (document.dispatchEvent(new CustomEvent('ewo-notice-open', { detail: { href }, cancelable: true }))) location.assign(href);
      });
      document.body.append(el);
      el.show(notice);
      // A dialog can't be missed; a banner that nobody touches has been read after a few seconds.
      if (notice.style === 'dialog') seen();
      else {
        let shown = 0;
        let done = false;
        const reading = setInterval(() => {
          if (!el.isConnected) return clearInterval(reading);
          if (held(notice)) {
            clearInterval(reading);
            el.remove();
            if (!done) wait();
            return;
          }
          if (!done && document.visibilityState === 'visible' && (shown += 250) >= READ_MS) {
            done = true;
            seen();
          }
        }, 250);
      }
    }, 300);
  };
  wait();
}

declare global {
  interface HTMLElementTagNameMap {
    'ewo-notice': EwoNotice;
  }
}
