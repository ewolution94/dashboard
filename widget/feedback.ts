// <ewo-feedback>: the feedback button every app puts in its settings (plans/feedback.md in the
// workspace). Dashboard builds this file into dist/widget/feedback.js and serves it on its apps' port;
// each app relays it as /_f.js and relays the report the visitor sends to /_f, both on the app's own
// origin, so no CSP changes. One script for every app: a change here reaches them all with
// Dashboard's next deploy, without vendoring Folio into each.
//
// It brings Folio's <ewo-sheet> (the iOS and focus fixes) and is styled by the page's own --ewo-*
// tokens, so it looks like the app it's in. Styles are constructed sheets, never <style> or style="":
// the strictest CSPs in the family allow no inline style. Every element is defined only if the page
// hasn't already (an app with its own Folio keeps its own <ewo-sheet>).
//
//   <ewo-feedback></ewo-feedback>                 a settings row: "Feedback", a few words, the button
//   <ewo-feedback variant="button"></ewo-feedback>  just the button (a footer, a menu)
//   document.querySelector('ewo-feedback').show()   from an app's own control
//
// The rows say the same in every app, two short lines each on a phone; the owner can word them otherwise in
// Dashboard (server/texts.mjs), the defaults are in row-texts.ts. What there is to know about the visitor's data
// sits behind the round i beside "Feedback". An app with more to say about its own adds it there:
//
//   <ewo-feedback><p slot="info">Your files never leave this device.</p></ewo-feedback>
//
// Without the script those words show as plain text, unless the app hides the element until it's defined.
//
// Where the owner switched it on (Dashboard's /feedback/button, server/coffee.mjs), a second row asks
// for a coffee: a plain link to their page at a payment service, and the imprint under it. An app with
// an imprint link of its own beside the button says so with `no-imprint`.
//
// If /_f.js doesn't load (Dashboard is down), the element stays undefined and shows nothing.

import { EwoElement, css, define, effectiveTheme, onPageLanguage, pageLanguage } from '../vendor/ewo/elements/base.js';
import '../vendor/ewo/elements/sheet.js';
import type { EwoSheet } from '../vendor/ewo/elements/sheet.js';
import { startCapture } from './capture.ts';
import { ROW_TEXTS } from './row-texts.ts';
import { startNotices, type Notice } from './notice.ts';

type Kind = 'bug' | 'idea';

const WORDS = {
  en: {
    name: 'Feedback',
    hint: ROW_TEXTS.feedback.en,
    about: 'What happens with your data',
    sent: 'Feedback is sent only when you press Send. With it go this page’s address, the screen size, language, theme, browser and any recent errors on the page.',
    also: 'If something breaks on a page, the error, the page’s address, your browser and screen size go to the owner so it can be fixed. Your IP address isn’t stored.',
    coffee: 'Coffee',
    coffeeHint: ROW_TEXTS.coffee.en,
    coffeeOpen: 'Buy me a coffee',
    imprint: 'Imprint',
    open: 'Send feedback',
    heading: 'Send feedback',
    what: 'What is it?',
    bug: 'A bug',
    idea: 'An idea',
    textBug: 'What happened?',
    textIdea: 'What’s your idea?',
    placeBug: 'What did you do, what did you expect, and what happened instead?',
    placeIdea: 'What would make this better for you?',
    contact: 'Your name or how to reach you',
    optional: 'optional',
    fine: 'Sent with your message: this page’s address, the screen size, language, theme, browser and any recent errors on the page.',
    cancel: 'Cancel',
    send: 'Send',
    sending: 'Sending…',
    thanks: 'Thank you!',
    thanksBody: 'It’s on its way.',
    close: 'Close',
    slow: 'That’s a lot at once. Try again in a few minutes.',
    failed: 'That didn’t go through. Your text is kept: try again in a moment.',
    offline: 'You’re offline. Your text is kept: send it when you’re back online.',
  },
  de: {
    name: 'Feedback',
    hint: ROW_TEXTS.feedback.de,
    about: 'Was mit deinen Daten passiert',
    sent: 'Feedback geht erst raus, wenn du auf Senden drückst. Mit dabei sind die Adresse dieser Seite, Bildschirmgröße, Sprache, Farbschema, Browser und die letzten Fehler auf der Seite.',
    also: 'Wenn auf einer Seite etwas schiefgeht, gehen die Fehlermeldung, die Adresse der Seite, dein Browser und die Bildschirmgröße an den Betreiber, damit es behoben werden kann. Deine IP-Adresse wird nicht gespeichert.',
    coffee: 'Kaffee',
    coffeeHint: ROW_TEXTS.coffee.de,
    coffeeOpen: 'Kaffee spendieren',
    imprint: 'Impressum',
    open: 'Feedback senden',
    heading: 'Feedback senden',
    what: 'Worum geht es?',
    bug: 'Ein Fehler',
    idea: 'Eine Idee',
    textBug: 'Was ist passiert?',
    textIdea: 'Was ist deine Idee?',
    placeBug: 'Was hast du gemacht, was hast du erwartet, und was ist stattdessen passiert?',
    placeIdea: 'Was würde es für dich besser machen?',
    contact: 'Dein Name oder wie man dich erreicht',
    optional: 'optional',
    fine: 'Mit deiner Nachricht gehen mit: die Adresse dieser Seite, Bildschirmgröße, Sprache, Farbschema, Browser und die letzten Fehler auf der Seite.',
    cancel: 'Abbrechen',
    send: 'Senden',
    sending: 'Wird gesendet …',
    thanks: 'Danke!',
    thanksBody: 'Ist unterwegs.',
    close: 'Schließen',
    slow: 'Das sind viele auf einmal. Versuch es in ein paar Minuten noch mal.',
    failed: 'Das hat nicht geklappt. Dein Text bleibt: versuch es gleich noch mal.',
    offline: 'Du bist offline. Dein Text bleibt: schick ihn, wenn du wieder online bist.',
  },
};
type Words = typeof WORDS.en;

// The page's last few script errors, for a bug report: the message and the file's name and line.
const errors: string[] = [];
const keep = (line: string) => {
  if (!line) return;
  errors.push(line.slice(0, 300));
  if (errors.length > 5) errors.shift();
};
addEventListener('error', (e) => {
  const file = e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : '';
  keep(`${e.message || String(e.error)}${file}`);
});
addEventListener('unhandledrejection', (e) => keep(`Unhandled: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`));

/** "Safari 18 · iOS": enough to reproduce a bug, too coarse to tell people apart. */
function browserName() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux|CrOS/.test(ua) ? 'Linux' : 'other';
  const found = [
    ['Edge', /Edg(?:A|iOS)?\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:CriOS|Chrome)\/(\d+)/],
    ['Safari', /Version\/(\d+).*Safari/],
  ].find(([, re]) => (re as RegExp).test(ua)) as [string, RegExp] | undefined;
  return `${found ? `${found[0]} ${ua.match(found[1])?.[1]}` : 'Browser'} · ${os}`;
}

/** The path without query or hash, a long random segment (an edit link's key) left out. */
function pagePath() {
  return location.pathname
    .split('/')
    .map((part) => (part.length >= 16 && /^[\w~.%-]+$/.test(part) ? '…' : part))
    .join('/')
    .slice(0, 200);
}

const DRAFT = 'ewo-feedback:draft';
const read = (): { kind?: Kind; text?: string; contact?: string } => {
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT) ?? '{}');
  } catch {
    return {};
  }
};
const save = (draft: { kind: Kind; text: string; contact: string } | null) => {
  try {
    if (draft) sessionStorage.setItem(DRAFT, JSON.stringify(draft));
    else sessionStorage.removeItem(DRAFT);
  } catch {}
};

// Lucide icons (ISC licence, lucide.dev).
const icon = (body: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  message: icon('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>', 15),
  coffee: icon('<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>', 15),
  bug: icon('<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>'),
  idea: icon('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>'),
  info: icon('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>', 15),
  check: icon('<path d="M20 6 9 17l-5-5"/>', 22),
};

const styles = css`
  :host { display: block; }
  :host([variant='button']) { display: inline-block; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  .row[hidden] { display: none; }
  .coffee { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--ewo-line, currentColor); }
  .fb[hidden] + .coffee { margin-top: 0; padding-top: 0; border-top: 0; }
  .imprint { display: inline-block; margin-top: 8px; padding: 6px 0; font-size: 13px; color: var(--ewo-fg-2); text-decoration: underline; text-underline-offset: 3px; }
  :host([no-imprint]) .imprint { display: none; }
  :host([variant='button']) .rows { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  :host([variant='button']) .coffee { margin: 0; padding: 0; border: 0; }
  :host([variant='button']) .imprint { margin: 0 0 0 4px; }
  /* Just the buttons, and the i where it belongs. */
  :host([variant='button']) .row:not([hidden]) { gap: 4px; }
  :host([variant='button']) :is(.title span, .name small, .name:not(:has(.info))) { display: none; }
  .name { display: grid; gap: 2px; min-width: 0; font-size: 14px; color: var(--ewo-fg); }
  .name small { font-size: 12px; line-height: 1.35; color: var(--ewo-fg-3); }
  .title { display: flex; align-items: center; gap: 6px; }
  .info { position: relative; flex: none; display: grid; place-items: center; width: 15px; height: 15px; border-radius: 50%; color: var(--ewo-fg-3); }
  .info[hidden] { display: none; }
  /* A finger's worth of room around the small i, without making the row taller. */
  .info::after { content: ''; position: absolute; inset: -14px; }
  @media (hover: hover) and (pointer: fine) { .info:hover { color: var(--ewo-fg); } }
  :host([variant='button']) .info { width: 30px; height: 30px; }
  :host([variant='button']) .info::after { inset: -7px 0; }
  .tip {
    position: fixed; inset: auto; box-sizing: border-box; width: min(320px, calc(100vw - 32px)); margin: 0; padding: 14px 16px; overflow: auto; overscroll-behavior: contain;
    border: 1px solid var(--ewo-line-strong, currentColor); border-radius: var(--ewo-r-md, 12px);
    background: var(--ewo-bg-raised, Canvas); background-clip: padding-box; color: var(--ewo-fg-2); box-shadow: 0 10px 30px rgb(0 0 0 / 0.18);
    font-size: 13px; line-height: 1.45; text-align: start; opacity: 0;
  }
  .tip.placed { opacity: 1; }
  .tip p { margin: 0; }
  /* The app's own rules for a paragraph would win over these without !important. */
  .tip ::slotted(*) { margin: 0 !important; padding: 0 !important; font: inherit !important; color: inherit !important; }
  .more { display: grid; gap: 8px; }
  .tip [hidden] { display: none; }
  .tip p:not([hidden]) ~ :is(p, .more) { margin-top: 8px; }
  .open {
    flex: none; display: inline-flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 14px;
    border-radius: var(--ewo-r-pill, 999px); border: 1px solid var(--ewo-line-strong, currentColor);
    background: var(--ewo-bg-raised, transparent); color: var(--ewo-fg); font-size: 13px; font-weight: 600; white-space: nowrap; text-decoration: none;
  }
  @media (hover: hover) and (pointer: fine) { .open:hover { background: var(--ewo-fill); } }

  .form { display: grid; gap: 8px; }
  .legend { font-size: 13px; font-weight: 600; color: var(--ewo-fg-2); }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 6px; }
  .kind {
    display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 46px; padding: 8px 10px;
    border-radius: var(--ewo-r-md, 10px); border: 1px solid var(--ewo-line-strong, currentColor);
    background: var(--ewo-bg-raised, transparent); color: var(--ewo-fg-2); font-size: 14px; font-weight: 600; text-align: center;
  }
  .kind[aria-pressed='true'] { color: var(--ewo-fg); border-color: var(--ewo-fg); box-shadow: inset 0 0 0 1px var(--ewo-fg); background: var(--ewo-fill, transparent); }
  .kind svg { flex: none; }
  label { font-size: 13px; font-weight: 600; color: var(--ewo-fg-2); }
  label span { font-weight: 400; color: var(--ewo-fg-3); }
  textarea, input {
    display: block; width: 100%; margin: 0 0 6px; padding: 10px 12px; font: inherit;
    /* 16px: iOS zooms the page into any field set smaller. */
    font-size: 16px; line-height: 1.4; color: var(--ewo-fg); background: var(--ewo-bg, Canvas);
    border: 1px solid var(--ewo-line-strong, currentColor); border-radius: var(--ewo-r-sm, 8px);
  }
  textarea { min-height: 128px; resize: vertical; }
  textarea::placeholder, input::placeholder { color: var(--ewo-fg-4, GrayText); }
  textarea:focus-visible, input:focus-visible { outline: var(--ewo-focus); outline-offset: 1px; }
  .fine { margin: 0; font-size: 12px; line-height: 1.45; color: var(--ewo-fg-3); }
  .msg { margin: 0; font-size: 13px; line-height: 1.4; color: var(--ewo-bad, #b3261e); }
  .msg:empty { display: none; }
  .hp { position: absolute; left: -10000px; width: 1px; height: 1px; opacity: 0; }

  .done { display: grid; justify-items: center; gap: 6px; padding: 22px 0 10px; text-align: center; }
  .done[hidden], .form[hidden] { display: none; }
  .tick { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%; color: var(--ewo-ok, currentColor); background: var(--ewo-fill, transparent); }
  .done strong { font-size: 18px; color: var(--ewo-fg); }
  .done p { margin: 0; font-size: 14px; color: var(--ewo-fg-2); }

  .foot { display: flex; justify-content: flex-end; gap: 8px; }
  .btn { min-height: 42px; padding: 0 18px; border-radius: var(--ewo-r-pill, 999px); font-size: 14px; font-weight: 600; }
  .quiet { color: var(--ewo-fg-2); }
  @media (hover: hover) and (pointer: fine) { .quiet:hover { background: var(--ewo-fill); } }
  .primary { background: var(--ewo-invert, CanvasText); color: var(--ewo-invert-ink, Canvas); }
  .primary:disabled { opacity: 0.4; cursor: default; }
`;

// The hosts where error reports are on, written over this string by Dashboard's server as it serves the
// script (server/feedback.mjs, withHosts; the switch is server/errors.mjs). Anything but a list, as in
// `vite dev`, means off. There the page's errors go to Dashboard on their own (capture.ts), and the
// words behind the i say so.
const ERRORS_ON: unknown = '__EWO_ERRORS_ON__';
const errorReports = Array.isArray(ERRORS_ON) && ERRORS_ON.includes(location.host);

// The hosts where the owner switched the button off in Dashboard: its server writes them over this
// string as it serves the script (server/feedback.mjs, withHosts).
const OFF: unknown = '__EWO_FEEDBACK_OFF__';
const feedbackOff = Array.isArray(OFF) && OFF.includes(location.host);

// The coffee row, written in the same way: the page it leads to and the hosts where it's on
// (server/coffee.mjs). Null while it shows nowhere; a string in `vite dev`.
const COFFEE: unknown = '__EWO_COFFEE__';
const coffeeAll = Object(COFFEE) as { url?: string; hosts?: string[] };
const coffeeUrl = coffeeAll.hosts?.includes(location.host) ? (coffeeAll.url ?? '') : '';

// The owner's own words for the two rows, by row and language, written in the same way (server/texts.mjs):
// they take the place of the defaults, before anything is drawn.
const TEXTS: unknown = '__EWO_TEXTS__';
const own = Object(TEXTS) as Partial<Record<'feedback' | 'coffee', Partial<Record<'en' | 'de', string>>>>;
for (const lang of ['en', 'de'] as const) {
  WORDS[lang].hint = own.feedback?.[lang] || WORDS[lang].hint;
  WORDS[lang].coffeeHint = own.coffee?.[lang] || WORDS[lang].coffeeHint;
}

const IMPRINT = 'https://ewolution.cloud/imprint/';

class EwoFeedback extends EwoElement {
  static styles = [styles];
  static observedAttributes = ['variant', 'label'];
  /** Whether this app sends its script errors to Dashboard on their own. */
  static readonly errorReports = errorReports;

  #kind: Kind = 'bug';
  #sending = false;
  #sent = false;
  #off?: () => void;
  #outer?: MutationObserver;
  #sheet!: EwoSheet;
  #text!: HTMLTextAreaElement;
  #contact!: HTMLInputElement;
  #trap!: HTMLInputElement;
  #msg!: HTMLElement;
  #send!: HTMLButtonElement;
  #info!: HTMLButtonElement;
  #tip!: HTMLElement;

  constructor() {
    super();
    // On the first row that shows: Feedback, or Coffee where Feedback is off.
    const info = `<button class="info" type="button" popovertarget="tip">${ICONS.info}</button>`;
    this.root.innerHTML = `
      <div class="rows">
      <div class="row fb"${feedbackOff ? ' hidden' : ''}>
        <span class="name"><span class="title"><span data-w="name"></span>${feedbackOff ? '' : info}</span><small data-w="hint"></small></span>
        <button class="open" type="button" part="button">${ICONS.message}<span data-w="open"></span></button>
      </div>
      ${
        coffeeUrl
          ? `<div class="row coffee">
        <span class="name"><span class="title"><span data-w="coffee"></span>${feedbackOff ? info : ''}</span><small data-w="coffeeHint"></small></span>
        <a class="open" part="button" target="_blank" rel="noopener noreferrer">${ICONS.coffee}<span data-w="coffeeOpen"></span></a>
      </div>
      <a class="imprint" href="${IMPRINT}" target="_blank" rel="noopener" data-w="imprint"></a>`
          : ''
      }
      </div>
      <div class="tip" id="tip" popover role="note">
        <p data-w="sent"${feedbackOff ? ' hidden' : ''}></p>
        <p data-w="also"${errorReports ? '' : ' hidden'}></p>
        <div class="more"><slot name="info"></slot></div>
      </div>
      <ewo-sheet>
        <span slot="heading" data-w="heading"></span>
        <div class="form" part="form">
          <span class="legend" id="what" data-w="what"></span>
          <div class="kinds" role="group" aria-labelledby="what">
            <button type="button" class="kind" data-kind="bug" aria-pressed="true">${ICONS.bug}<span data-w="bug"></span></button>
            <button type="button" class="kind" data-kind="idea" aria-pressed="false">${ICONS.idea}<span data-w="idea"></span></button>
          </div>
          <label for="text"></label>
          <textarea id="text" rows="5" maxlength="4000" enterkeyhint="enter"></textarea>
          <label for="contact"><span data-w="contact"></span> <span>(<span data-w="optional"></span>)</span></label>
          <input id="contact" type="text" maxlength="200" autocomplete="off" />
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
          <p class="fine" data-w="fine"></p>
          <p class="msg" role="status" aria-live="polite"></p>
        </div>
        <div class="done" hidden role="status">
          <span class="tick">${ICONS.check}</span>
          <strong data-w="thanks"></strong>
          <p data-w="thanksBody"></p>
        </div>
        <div slot="footer" class="foot">
          <button type="button" class="btn quiet cancel" data-w="cancel"></button>
          <button type="button" class="btn primary send" data-w="send"></button>
        </div>
      </ewo-sheet>`;
    const $ = <T extends Element>(s: string) => this.root.querySelector(s) as T;
    this.#sheet = $('ewo-sheet');
    this.#text = $('#text');
    this.#contact = $('#contact');
    this.#trap = $('.hp');
    this.#msg = $('.msg');
    this.#send = $('.send');
    this.#info = $('.info');
    this.#tip = $('.tip');

    if (coffeeUrl) $<HTMLAnchorElement>('.coffee .open').href = coffeeUrl;
    // Nothing to tell where Feedback and error reports are off and the app adds nothing.
    const slot = $<HTMLSlotElement>('.tip slot');
    const told = () => {
      const more = slot.assignedElements().length > 0;
      slot.parentElement!.hidden = !more;
      this.#info.hidden = feedbackOff && !errorReports && !more;
    };
    slot.addEventListener('slotchange', told);
    told();
    this.#tip.addEventListener('toggle', (e) => {
      if ((e as ToggleEvent).newState === 'open') this.#follow();
      else this.#tip.classList.remove('placed');
    });
    $('.fb .open').addEventListener('click', () => this.show());
    $('.cancel').addEventListener('click', () => this.#sheet.close());
    this.#send.addEventListener('click', () => (this.#sent ? this.#sheet.close() : void this.#submit()));
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.kind')) b.addEventListener('click', () => this.#pick(b.dataset.kind as Kind));
    for (const field of [this.#text, this.#contact]) field.addEventListener('input', () => this.#changed());
    // ⌘/Ctrl+Enter sends from the text.
    this.#text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void this.#submit();
      }
    });
    // What happens in the sheet stays in the widget. Folio's <ewo-sheet> emits `cancel` and `close`
    // as bubbling, composed events, so the app's settings sheet around this one took them for its own:
    // its dialog's cancel handler kept this sheet open (modal, and hidden with its ancestor) and closed
    // the settings, which left the whole page taking no input (Fermata and Cantina, 2026-12-01). Keys
    // and the clipboard stay in too: past the shadow root their target is <ewo-feedback>, not a field,
    // so the apps' shortcuts would take what's typed here. Folio's focus tracking listens in the
    // capture phase and still sees the keys; the dialog's Escape is the browser's and still works.
    for (const type of ['cancel', 'close', 'keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut']) {
      this.#sheet.addEventListener(type, (e) => e.stopPropagation());
    }
    this.#sheet.addEventListener('close', () => {
      if (this.#sent) this.#reset();
    });
  }

  connectedCallback() {
    this.#off = onPageLanguage(() => this.#words());
    const draft = read();
    this.#text.value = draft.text ?? '';
    this.#contact.value = draft.contact ?? '';
    this.#pick(draft.kind === 'idea' ? 'idea' : 'bug', false);
    this.#words();
    // When the sheet this one sits in closes on its own (the app's code, a swipe back), this one closes
    // with it: left open behind a hidden ancestor it would still be modal, and the page would freeze.
    // Folio's <ewo-sheet> or an app's own <dialog> (Cantina's): both carry `open` as an attribute.
    const outer = this.closest('ewo-sheet, dialog');
    if (outer) {
      this.#outer = new MutationObserver(() => {
        if (!outer.hasAttribute('open') && this.#sheet.open) this.#sheet.close();
      });
      this.#outer.observe(outer, { attributes: true, attributeFilter: ['open'] });
    }
  }

  disconnectedCallback() {
    removeEventListener('pointerdown', this.#outside, true);
    this.#off?.();
    this.#outer?.disconnect();
    this.#outer = undefined;
  }

  attributeChangedCallback() {
    this.#words();
  }

  // The words behind the i, in the top layer over the app's own sheet: above the i, or below it where
  // there's more room, and closed once the i moves (the sheet scrolls or slides away). A sheet's scroll
  // stays inside its shadow root, so the i's place is looked at each frame while the words are open.
  #follow() {
    const { left, top, bottom, width } = this.#info.getBoundingClientRect();
    const gap = 10;
    const edge = 16;
    const above = top - gap - edge;
    const below = innerHeight - bottom - gap - edge;
    const up = above >= Math.min(this.#tip.scrollHeight + 2, below);
    const style = this.#tip.style;
    style.maxHeight = `${Math.max(up ? above : below, 80)}px`;
    // Over the i, reaching towards the middle of the window, so it stays within the app's sheet.
    const x = left + width / 2;
    const wide = this.#tip.offsetWidth;
    style.left = `${Math.max(edge, Math.min(x < innerWidth / 2 ? x - 28 : x + 28 - wide, innerWidth - wide - edge))}px`;
    style.top = `${up ? Math.max(edge, top - gap - this.#tip.offsetHeight) : bottom + gap}px`;
    this.#tip.classList.add('placed');
    addEventListener('pointerdown', this.#outside, true);
    const watch = () => {
      if (!this.#tip.matches(':popover-open')) return removeEventListener('pointerdown', this.#outside, true);
      const now = this.#info.getBoundingClientRect();
      if (Math.abs(now.top - top) > 2 || Math.abs(now.left - left) > 2) this.#tip.hidePopover();
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  }

  // iOS before 18.3 doesn't close a popover on a tap beside it.
  #outside = (e: Event) => {
    const path = e.composedPath();
    if (!path.includes(this.#tip) && !path.includes(this.#info) && this.#tip.matches(':popover-open')) this.#tip.hidePopover();
  };

  /** The sheet is open or a report is on its way: the page's error batch waits (capture.ts). */
  get busy() {
    return this.#sheet.open || this.#sending;
  }

  /** Opens the sheet, from the element's own button or an app's control. */
  show() {
    if (feedbackOff) return;
    this.#sheet.open = true;
  }

  get #w(): Words {
    return WORDS[pageLanguage()];
  }

  #words() {
    const w = this.#w;
    for (const node of this.root.querySelectorAll<HTMLElement>('[data-w]')) node.textContent = w[node.dataset.w as keyof Words];
    for (const node of [this.#info, this.#tip]) node.setAttribute('aria-label', w.about);
    const open = this.getAttribute('label');
    if (open) (this.root.querySelector('[data-w="open"]') as HTMLElement).textContent = open;
    this.#sheet.setAttribute('label', w.heading);
    (this.root.querySelector('label[for="text"]') as HTMLElement).textContent = this.#kind === 'bug' ? w.textBug : w.textIdea;
    this.#text.placeholder = this.#kind === 'bug' ? w.placeBug : w.placeIdea;
    this.#send.textContent = this.#sent ? w.close : this.#sending ? w.sending : w.send;
    (this.root.querySelector('.cancel') as HTMLElement).hidden = this.#sent;
    this.#valid();
  }

  #pick(kind: Kind, remember = true) {
    this.#kind = kind;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.kind')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    this.#words();
    if (remember) this.#changed();
  }

  #changed() {
    this.#msg.textContent = '';
    save({ kind: this.#kind, text: this.#text.value, contact: this.#contact.value });
    this.#valid();
  }

  #valid() {
    this.#send.disabled = !this.#sent && (this.#sending || this.#text.value.trim().length < 3);
  }

  async #submit() {
    if (this.#sending || this.#sent || this.#text.value.trim().length < 3) return;
    const w = this.#w;
    if (!navigator.onLine) {
      this.#msg.textContent = w.offline;
      return;
    }
    this.#sending = true;
    this.#words();
    let status = 0;
    try {
      const res = await fetch('/_f', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'omit',
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          kind: this.#kind,
          text: this.#text.value,
          contact: this.#contact.value,
          website: this.#trap.value,
          path: pagePath(),
          viewport: `${innerWidth}×${innerHeight}`,
          lang: pageLanguage(),
          theme: effectiveTheme(),
          browser: browserName(),
          errors: this.#kind === 'bug' ? errors : [],
        }),
      });
      status = res.status;
    } catch {}
    this.#sending = false;
    if (status === 201) {
      this.#sent = true;
      save(null);
      (this.root.querySelector('.form') as HTMLElement).hidden = true;
      (this.root.querySelector('.done') as HTMLElement).hidden = false;
      this.emit('feedback-sent', { kind: this.#kind });
    } else {
      this.#msg.textContent = status === 429 ? w.slow : navigator.onLine ? w.failed : w.offline;
    }
    this.#words();
  }

  #reset() {
    this.#sent = false;
    this.#text.value = '';
    this.#contact.value = '';
    (this.root.querySelector('.form') as HTMLElement).hidden = false;
    (this.root.querySelector('.done') as HTMLElement).hidden = true;
    this.#pick('bug', false);
  }
}

// Switched off, and no coffee row either: the element is never defined, so each app's
// `.feedback:has(ewo-feedback:not(:defined))` keeps the whole row hidden.
if (!feedbackOff || coffeeUrl) define('ewo-feedback', EwoFeedback);

// The update notices, by host: only the apps that take them are in there, with their live notice or
// null (server/notices.mjs, written in like the two lists above). Any other app's page stops here.
const NOTICES: unknown = '__EWO_NOTICES__';
const noticeHere = Object.entries(Object(NOTICES) as Record<string, Notice | null>).find(([host]) => host === location.host);
if (noticeHere) startNotices(noticeHere[1]);

// The page's errors, where the app's reports are on, with the same coarse context a report carries.
if (errorReports) {
  startCapture({
    context: () => ({ path: pagePath(), viewport: `${innerWidth}×${innerHeight}`, lang: pageLanguage(), browser: browserName() }),
    held: () => [...document.querySelectorAll('ewo-feedback')].some((el) => (el as Partial<EwoFeedback>).busy),
  });
}

declare global {
  interface HTMLElementTagNameMap {
    'ewo-feedback': EwoFeedback;
  }
}
