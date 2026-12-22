<!--
  Update notices (plans/update-notices.md): a banner or a dialog an app shows once after an update, to
  people who used it before. Written here, or started from one of the release notes below; most updates
  get none. "Try it" shows the real thing on this page (widget/notice.ts), in this page's colours.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import '../../widget/notice.ts';
  import { addNotice, deleteNotice, editNotice, endNotice, getNotices, type NoticeDraft, type NoticeStyle, type NoticeWords, type UpdateNotice } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { scopeName, when } from '../lib/describe.ts';
  import { locale, t } from '../lib/i18n/index.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  const MAX = { title: 60, body: 240, href: 200 };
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
  let titleEn = $state('');
  let titleDe = $state('');
  let bodyEn = $state('');
  let bodyDe = $state('');
  let href = $state('');
  let form: HTMLElement | undefined = $state();

  const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
  const badLink = $derived(clean(href) !== '' && !/^\/(?![/\\])[^\s\\]*$/.test(clean(href)));
  const ready = $derived(!!app && !!clean(titleEn) && !!clean(bodyEn) && !badLink);
  const words = $derived<NoticeWords>({
    style,
    title: { en: clean(titleEn), ...(clean(titleDe) && { de: clean(titleDe) }) },
    body: { en: clean(bodyEn), ...(clean(bodyDe) && { de: clean(bodyDe) }) },
    ...(clean(href) && { href: clean(href) }),
  });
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

  async function open(id: number | 'new', from: Partial<UpdateNotice> = {}) {
    editing = id;
    app = from.app ?? sorted[0] ?? '';
    style = from.style ?? 'banner';
    titleEn = from.title?.en ?? '';
    titleDe = from.title?.de ?? '';
    bodyEn = from.body?.en ?? '';
    bodyDe = from.body?.de ?? '';
    href = from.href ?? '';
    await tick();
    form?.querySelector<HTMLElement>('ewo-field')?.focus({ preventScroll: true });
    form?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  /**
   * From a release note: the words the app brought for it (title, German, the page its button opens),
   * else the note's sentence to start from. `reworded` is the owner's wording on What's new, if any.
   */
  export function start(slug: string, note: string, reworded: string | null) {
    const draft = drafts[slug]?.find((d) => d.note === note);
    void open('new', { app: slug, title: draft?.title, body: { ...draft?.body, en: reworded ?? draft?.body.en ?? note }, href: draft?.href });
  }

  async function run(work: () => Promise<unknown>, done: string) {
    if (busy) return;
    busy = true;
    try {
      await work();
      await load();
      toast(done);
      return true;
    } catch {
      toast(t('toast.failed'), { tone: 'bad' });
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
        <ewo-segmented label={t('notices.style')} value={style} options={styleOptions} onchange={(e) => (style = e.detail.value as NoticeStyle)}></ewo-segmented>
      </div>
      <div class="two">
        <ewo-field label={t('notices.titleEn')} maxlength={MAX.title} counter value={titleEn} oninput={(e) => (titleEn = e.detail.value)}></ewo-field>
        <ewo-field label={t('notices.titleDe')} maxlength={MAX.title} counter value={titleDe} oninput={(e) => (titleDe = e.detail.value)}></ewo-field>
        <ewo-field multiline autogrow rows={3} label={t('notices.bodyEn')} maxlength={MAX.body} counter value={bodyEn} oninput={(e) => (bodyEn = e.detail.value)}></ewo-field>
        <ewo-field multiline autogrow rows={3} label={t('notices.bodyDe')} maxlength={MAX.body} counter value={bodyDe} oninput={(e) => (bodyDe = e.detail.value)}></ewo-field>
        <ewo-field label={t('notices.link')} hint={clean(href) ? t('notices.linkHint') : t('notices.linkNone')} placeholder="/stats" maxlength={MAX.href} error={badLink ? t('notices.linkBad') : ''} value={href} oninput={(e) => (href = e.detail.value)}></ewo-field>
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
            <p>{n.body.en}</p>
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
    .form,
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
