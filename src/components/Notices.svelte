<!--
  Update notices (plans/update-notices.md): a banner or a dialog an app shows once after an update, to
  people who used it before. Written here, or started from release notes below: several notes of one
  app go out together, one line each, since an app has one live notice and a second would end the first.
  Most updates get none. "Try it" shows the real thing on this page (widget/notice.ts), in this page's colours.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import '../../widget/notice.ts';
  import { addNotice, deleteNotice, editNotice, endNotice, getNotices, type NoticeDraft, type NoticeStyle, type NoticeWords, type UpdateNotice } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { scopeName, when } from '../lib/describe.ts';
  import { translate } from '../lib/i18n/core.ts';
  import { locale, t } from '../lib/i18n/index.svelte.ts';
  import { leave } from '../lib/leave.svelte.ts';
  import { SignedOut } from '../lib/session.ts';
  import AppIcon from './AppIcon.svelte';

  const MAX = { title: 60, body: 240, href: 200, line: 240, lines: 6 };
  /** From this many lines a dialog reads better than a banner, unless the owner picked one. */
  const DIALOG_FROM = 3;

  interface Line {
    id: number;
    en: string;
    de: string;
  }
  let nextLine = 0;
  const line = (en = '', de = ''): Line => ({ id: ++nextLine, en, de });
  const LIVE_DAYS = 30;

  let { apps = $bindable([]) }: { apps?: string[] } = $props();

  let notices = $state.raw<UpdateNotice[]>([]);
  let drafts = $state.raw<Record<string, NoticeDraft[]>>({});
  let loaded = $state(false);
  let failed = $state(false);
  let busy = $state(false);
  let all = $state(false);
  /** The form: null closed, 'new', or the id of the one being reworded. */
  let editing = $state<number | 'new' | null>(null);
  let app = $state('');
  let style = $state<NoticeStyle>('banner');
  /** Whether the owner chose the style; until then it follows the number of lines. */
  let styleSet = $state(false);
  let titleEn = $state('');
  let titleDe = $state('');
  /** One line is the notice's text; several are a list, one per release note. */
  let lines = $state<Line[]>([line()]);
  let href = $state('');
  /** Where the picked notes point to different pages, so none was filled in. */
  let hrefsDiffer = $state(false);
  let form: HTMLElement | undefined = $state();
  /** On a phone the lines move by their grip only: the arrows would leave the text too little room. */
  const narrowScreen = matchMedia('(max-width: 759px)');
  let phone = $state(narrowScreen.matches);
  $effect(() => {
    const sync = () => (phone = narrowScreen.matches);
    narrowScreen.addEventListener('change', sync);
    return () => narrowScreen.removeEventListener('change', sync);
  });

  const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
  const badLink = $derived(clean(href) !== '' && !/^\/(?![/\\])[^\s\\]*$/.test(clean(href)));
  const ready = $derived(!!app && !!clean(titleEn) && lines.every((l) => !!clean(l.en)) && !badLink);
  const pair = (en: string, de: string) => ({ en: clean(en), ...(clean(de) && { de: clean(de) }) });
  const words = $derived<NoticeWords>({
    style,
    title: pair(titleEn, titleDe),
    ...(lines.length === 1 ? { body: pair(lines[0].en, lines[0].de) } : { lines: lines.map((l) => pair(l.en, l.de)) }),
    ...(clean(href) && { href: clean(href) }),
  });
  const many = $derived(lines.length > 1);
  const shown = $derived(all ? notices : notices.filter((n, i) => n.live || i < 3));
  const replaces = $derived(editing === 'new' && notices.some((n) => n.app === app && n.live));
  const name = (slug: string) => (data.state ? scopeName(data.state, slug) : slug);
  const sorted = $derived([...apps].sort((a, b) => name(a).localeCompare(name(b), locale())));
  const styleOptions = $derived((['banner', 'dialog'] as NoticeStyle[]).map((value) => ({ value, label: t(`notices.${value}`) })));
  const until = (n: UpdateNotice) => new Date(Date.parse(n.at) + LIVE_DAYS * 24 * 3600_000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

  async function load() {
    try {
      const got = await getNotices();
      notices = got.notices;
      apps = got.apps;
      drafts = got.drafts;
      failed = false;
    } catch {
      failed = true;
    } finally {
      loaded = true;
    }
  }
  onMount(load);

  /** The form as it opened: written in since, leaving it asks first. */
  let opened = '';
  const written = () => JSON.stringify([titleEn, titleDe, href, lines.map((l) => [l.en, l.de])]);
  const unfinished = () => editing !== null && written() !== opened;
  $effect(() => leave.hold(unfinished));
  /** Another notice takes this form's place: with something written in it, the owner is asked. */
  const instead = (go: () => void) => (unfinished() ? leave.try(go) : go());

  const open = (id: number | 'new', from: Partial<UpdateNotice> = {}) => instead(() => void fillIn(id, from));

  async function fillIn(id: number | 'new', from: Partial<UpdateNotice>, differ = false) {
    editing = id;
    app = from.app ?? sorted[0] ?? '';
    const given = from.lines?.length ? from.lines : [from.body ?? { en: '' }];
    lines = given.map((l) => line(l.en, l.de ?? ''));
    styleSet = !!from.style;
    style = from.style ?? (lines.length >= DIALOG_FROM ? 'dialog' : 'banner');
    titleEn = from.title?.en ?? '';
    titleDe = from.title?.de ?? '';
    href = from.href ?? '';
    hrefsDiffer = differ;
    opened = written();
    await tick();
    form?.querySelector<HTMLElement>('ewo-field')?.focus({ preventScroll: true });
    form?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /**
   * From release notes of one app, in the order picked: one line each, the words the app brought for
   * the note (its German too), else the note's sentence; `text` is the owner's wording on What's new,
   * if any. The title is the drafts' when they share one, else "What's new in …"; the button's page
   * only when the drafts agree on one.
   */
  export function start(slug: string, notes: { note: string; text: string | null }[], picked: () => void) {
    const found = notes.map(({ note, text }) => ({ note, text, draft: drafts[slug]?.find((d) => d.note === note) }));
    const titles = new Set(found.map((f) => (f.draft ? `${f.draft.title.en}\n${f.draft.title.de ?? ''}` : '')));
    const shared = titles.size === 1 && found[0].draft ? found[0].draft.title : null;
    const app = name(slug);
    const hrefs = new Set(found.map((f) => f.draft?.href).filter(Boolean));
    const from = {
      app: slug,
      title: shared ?? { en: translate('notices.titleFor', { app }, 'en'), de: translate('notices.titleFor', { app }, 'de') },
      lines: found.map((f) => ({ en: f.text ?? f.draft?.body.en ?? f.note, de: f.draft?.body.de })),
      href: hrefs.size === 1 ? [...hrefs][0] : undefined,
    };
    instead(() => {
      picked();
      void fillIn('new', from, hrefs.size > 1);
    });
  }

  /**
   * Folio's field sizes an autogrow box when it renders, which inside the reorder list is before the
   * row has its width, so a long line came out clipped. Asking it to render again whenever its width
   * changes measures it at the size it shows.
   */
  function regrow(el: HTMLElement) {
    let width = 0;
    const seen = new ResizeObserver(([entry]) => {
      const now = Math.round(entry.contentRect.width);
      if (now === width) return;
      width = now;
      el.setAttribute('rows', el.getAttribute('rows') ?? '1');
    });
    seen.observe(el);
    return { destroy: () => seen.disconnect() };
  }

  function setLines(next: Line[]) {
    lines = next;
    if (!styleSet) style = lines.length >= DIALOG_FROM ? 'dialog' : 'banner';
  }
  const edit = (id: number, change: Partial<Line>) => (lines = lines.map((l) => (l.id === id ? { ...l, ...change } : l)));
  function reorder(order: string[]) {
    const byId = new Map(lines.map((l) => [String(l.id), l]));
    lines = order.map((id) => byId.get(id)!).filter(Boolean);
  }

  async function run(work: () => Promise<unknown>, done: string) {
    if (busy) return;
    busy = true;
    try {
      await work();
      await load();
      toast(done);
      return true;
    } catch (error) {
      if (!(error instanceof SignedOut)) toast(t('toast.failed'), { tone: 'bad' });
      return false;
    } finally {
      busy = false;
    }
  }

  async function send() {
    if (!ready || editing === null) return;
    const id = editing;
    const ok = await (id === 'new' ? run(() => addNotice(app, words), t('notices.sent', { app: name(app) })) : run(() => editNotice(id, words), t('notices.reworded')));
    if (ok) editing = null;
  }

  function tryIt() {
    document.querySelector('ewo-notice')?.remove();
    const el = document.createElement('ewo-notice');
    document.body.append(el);
    el.show({ at: Date.now(), ...words });
  }
</script>

<section class="card">
  <div class="cardh">
    <span>{t('notices.heading')}</span>
    {#if editing === null && apps.length}<ewo-button size="sm" onclick={() => open('new')}>{t('notices.new')}</ewo-button>{/if}
  </div>

  {#if editing !== null}
    <form
      class="form"
      bind:this={form}
      onsubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div class="pick">
        {#if editing === 'new' && apps.length > 1}
          <label class="which">
            <AppIcon slug={app} name={name(app)} size="sm" />
            <select aria-label={t('notices.app')} bind:value={app}>
              {#each sorted as slug (slug)}<option value={slug}>{name(slug)}</option>{/each}
            </select>
          </label>
        {:else}
          <span class="app"><AppIcon slug={app} name={name(app)} size="sm" />{name(app)}</span>
        {/if}
        <ewo-segmented label={t('notices.style')} value={style} options={styleOptions} onchange={(e) => ((style = e.detail.value as NoticeStyle), (styleSet = true))}></ewo-segmented>
      </div>
      <div class="two">
        <ewo-field label={t('notices.titleEn')} maxlength={MAX.title} counter value={titleEn} oninput={(e) => (titleEn = e.detail.value)}></ewo-field>
        <ewo-field label={t('notices.titleDe')} maxlength={MAX.title} counter value={titleDe} oninput={(e) => (titleDe = e.detail.value)}></ewo-field>
        {#if !many}
          <ewo-field multiline autogrow rows={3} label={t('notices.bodyEn')} maxlength={MAX.body} counter value={lines[0].en} oninput={(e) => edit(lines[0].id, { en: e.detail.value })}></ewo-field>
          <ewo-field multiline autogrow rows={3} label={t('notices.bodyDe')} maxlength={MAX.body} counter value={lines[0].de} oninput={(e) => edit(lines[0].id, { de: e.detail.value })}></ewo-field>
        {/if}
      </div>
      {#if many}
        <div class="lines">
          <div class="linesh"><span>{t('notices.lines')}</span><span class="n">{t('notices.linesCount', { n: lines.length, max: MAX.lines })}</span></div>
          <ewo-reorder label={t('notices.lines')} arrows={!phone} onchange={(e) => e.target === e.currentTarget && reorder([...e.detail.order])}>
            {#each lines as l, i (l.id)}
              <div class="line" data-key={String(l.id)} data-label={clean(l.en) || t('notices.lineN', { n: i + 1 })}>
                <span class="num">{String(i + 1).padStart(2, '0')}</span>
                <ewo-field use:regrow multiline autogrow rows={1} size="sm" label={t('notices.lineEn', { n: i + 1 })} maxlength={MAX.line} value={l.en} oninput={(e) => edit(l.id, { en: e.detail.value })}></ewo-field>
                <ewo-field use:regrow multiline autogrow rows={1} size="sm" label={t('notices.lineDe', { n: i + 1 })} maxlength={MAX.line} value={l.de} oninput={(e) => edit(l.id, { de: e.detail.value })}></ewo-field>
                <ewo-button class="rm" size="sm" variant="quiet" icon label={t('notices.removeLine', { n: i + 1 })} onclick={() => setLines(lines.filter((x) => x.id !== l.id))}>
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
                </ewo-button>
              </div>
            {/each}
          </ewo-reorder>
        </div>
      {/if}
      <div class="more-lines">
        {#if lines.length < MAX.lines}
          <ewo-button size="sm" onclick={() => setLines([...lines, line()])}>
            <span slot="start" class="ic"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg></span>
            {t('notices.addLine')}
          </ewo-button>
        {/if}
      </div>
      <div class="two">
        <ewo-field label={t('notices.link')} hint={clean(href) ? t('notices.linkHint') : hrefsDiffer ? t('notices.linkDiffer') : t('notices.linkNone')} placeholder="/stats" maxlength={MAX.href} error={badLink ? t('notices.linkBad') : ''} value={href} oninput={(e) => (href = e.detail.value)}></ewo-field>
      </div>
      <p class="fine">{editing === 'new' ? t('notices.fine') : t('notices.fineEdit')}{#if replaces}&nbsp;{t('notices.replaces')}{/if}</p>
      <div class="acts">
        <ewo-button size="sm" variant="primary" disabled={!ready || busy} onclick={send}>{editing === 'new' ? t('notices.send') : t('notices.save')}</ewo-button>
        <ewo-button size="sm" disabled={!ready} onclick={tryIt}>{t('notices.try')}</ewo-button>
        <ewo-button size="sm" variant="quiet" onclick={() => (editing = null)}>{t('notices.cancel')}</ewo-button>
      </div>
    </form>
  {/if}

  {#if failed && !notices.length}
    <ewo-empty compact tone="bad" heading={t('notices.failed')}>
      <ewo-button slot="actions" size="sm" onclick={load}>{t('load.retry')}</ewo-button>
    </ewo-empty>
  {:else if loaded && !notices.length && editing === null}
    <ewo-empty compact heading={t('notices.none')}>{t('notices.noneBody')}</ewo-empty>
  {:else if notices.length}
    <ul class="list">
      {#each shown as n (n.id)}
        <li class="it" class:over={!n.live}>
          <span class="app"><AppIcon slug={n.app} name={name(n.app)} size="sm" />{name(n.app)}</span>
          <div class="body">
            <b>{n.title.en}</b>
            {#if n.lines?.length}
              <ul class="ls">{#each n.lines as l, i (i)}<li>{l.en}</li>{/each}</ul>
            {:else if n.body}
              <p>{n.body.en}</p>
            {/if}
          </div>
          <div class="meta">
            {#if n.live}<ewo-badge size="sm" variant="soft" tone="ok">{t('notices.live')}</ewo-badge>{/if}
            <span class="when">{t(`notices.${n.style}`)} · {n.live ? t('notices.until', { when: until(n) }) : when(n.at)}</span>
          </div>
          <div class="ops">
            {#if n.live}
              <ewo-button size="sm" variant="quiet" onclick={() => open(n.id, n)}>{t('notices.edit')}</ewo-button>
              <ewo-button size="sm" variant="quiet" disabled={busy} onclick={() => run(() => endNotice(n.id), t('notices.ended'))}>{t('notices.end')}</ewo-button>
            {:else}
              <ewo-button size="sm" variant="quiet" disabled={busy} onclick={() => run(() => deleteNotice(n.id), t('notices.deleted'))}>{t('notices.delete')}</ewo-button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    {#if shown.length < notices.length}
      <div class="more"><ewo-button size="sm" variant="quiet" onclick={() => (all = true)}>{t('notices.all', { n: notices.length })}</ewo-button></div>
    {/if}
  {/if}
</section>

<style>
  .form {
    display: grid;
    /* Clear of the phone's sticky bar. */
    scroll-margin-top: 140px;
    gap: 14px;
    padding: 14px 16px 16px;
  }
  .form:not(:last-child) {
    border-bottom: 1px solid var(--ewo-line);
  }
  .pick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }
  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 12px 16px;
  }
  .which {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  /* Folio has no select; this one wears its field's look, with the browser's own list. */
  .which select {
    appearance: none;
    height: 38px;
    padding: 0 34px 0 12px;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    color: var(--ewo-fg);
    background:
      linear-gradient(45deg, transparent 50%, var(--ewo-fg-3) 50%) right 17px center / 5px 5px no-repeat,
      linear-gradient(-45deg, transparent 50%, var(--ewo-fg-3) 50%) right 12px center / 5px 5px no-repeat,
      var(--ewo-fill, transparent);
    border: 1px solid var(--ewo-line-strong);
    border-radius: var(--ewo-r-sm, 10px);
    cursor: pointer;
  }
  .lines {
    display: grid;
    gap: 6px;
  }
  .linesh {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;
    font-weight: 600;
  }
  .linesh .n {
    font: 400 12px/1.4 var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .line {
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px 12px;
    width: 100%;
  }
  .line .num {
    padding-top: 7px;
    font: 400 12px/1.4 var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .rm {
    align-self: center;
  }
  .rm svg,
  .ic {
    display: inline-flex;
  }
  .ic,
  .ic svg {
    width: 14px;
    height: 14px;
  }
  .more-lines {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .ls {
    display: grid;
    gap: 2px;
    margin: 0;
    padding-left: 18px;
    color: var(--ewo-fg-2);
  }
  .fine {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ewo-fg-3);
    max-width: 75ch;
    text-wrap: pretty;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .app {
    grid-area: app;
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 13px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .it {
    display: grid;
    grid-template-columns: minmax(110px, 150px) minmax(0, 1fr) auto;
    grid-template-areas: 'app body meta' 'app body ops';
    align-items: start;
    gap: 6px 16px;
    padding: 12px 16px;
  }
  .it + .it {
    border-top: 1px solid var(--ewo-line);
  }
  .body {
    grid-area: body;
    display: grid;
    gap: 3px;
    line-height: 1.5;
    max-width: 75ch;
    overflow-wrap: anywhere;
  }
  .body p {
    color: var(--ewo-fg-2);
  }
  .over .body,
  .over .body p,
  .over .app {
    color: var(--ewo-fg-3);
  }
  .meta {
    grid-area: meta;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .when {
    font-size: 12px;
    color: var(--ewo-fg-3);
    white-space: nowrap;
  }
  .ops {
    grid-area: ops;
    display: flex;
    justify-content: flex-end;
    gap: 2px;
  }
  .more {
    padding: 6px 10px 10px;
    border-top: 1px solid var(--ewo-line);
  }
  @media (max-width: 759px) {
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
    /* The grip already marks the row: the number gives its room to the text. */
    .line {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: 'en rm' 'de rm';
      gap: 8px;
    }
    .line .num {
      display: none;
    }
    .line ewo-field:nth-of-type(1) {
      grid-area: en;
    }
    .line ewo-field:nth-of-type(2) {
      grid-area: de;
    }
    .line .rm {
      grid-area: rm;
    }
    .form {
      padding-inline: 14px;
    }
  }
  /* Beside the buttons a sentence needs a wide page; below that it has a line of its own. */
  @media (max-width: 1180px) {
    .it {
      padding-inline: 14px;
    }
    .it {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: 'app meta' 'body body' 'ops ops';
      gap: 8px 10px;
    }
    .ops {
      justify-content: flex-start;
      margin-left: -8px;
    }
  }
</style>
