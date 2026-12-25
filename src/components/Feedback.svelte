<!--
  What the apps' visitors sent from the feedback button (plans/feedback.md in the workspace): bugs and
  ideas, newest first. An item opens to its reports and their context. Set its status and kind, keep a
  note (a plan, a commit, why not), merge it into an item that says the same, or delete it (spam, a
  test). "Copy for a session" puts the items shown on the clipboard as Markdown, without anyone's
  contact, for an app's Claude session to plan from.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import { deleteFeedback, getFeedback, mergeFeedback, splitFeedback, updateFeedback, type FeedbackItem, type FeedbackKind, type FeedbackStatus } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { when } from '../lib/describe.ts';
  import { t, tn, type MessageKey } from '../lib/i18n/index.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { doubled } from '../lib/press.ts';
  import { SignedOut } from '../lib/session.ts';
  import SwitchesLink from './SwitchesLink.svelte';

  type Show = 'open' | 'new' | 'planned' | 'closed' | 'all';

  let items = $state.raw<FeedbackItem[]>([]);
  let loaded = $state(false);
  let failed = $state(false);
  let show = $state<Show>('open');
  let kind = $state<'all' | FeedbackKind>('all');
  let query = $state('');
  let opened = $state<number | null>(null);
  let merging = $state<number | null>(null);
  let deleting = $state<number | null>(null);

  const KIND: Record<FeedbackKind, string> = $derived({ bug: t('feedback.bug'), idea: t('feedback.idea') });
  const STATUS: Record<FeedbackStatus, string> = $derived({ new: t('feedback.new'), planned: t('feedback.planned'), done: t('feedback.done'), wont: t('feedback.wont') });
  const TONE: Record<FeedbackStatus, 'accent' | 'info' | 'ok' | 'neutral'> = { new: 'accent', planned: 'info', done: 'ok', wont: 'neutral' };

  // Where the button shows, for the link to its page.
  const withButton = $derived(data.state?.apps.filter((a) => a.feedback).length ?? 0);
  const shownIn = $derived(withButton - (data.state?.feedbackOff?.filter((s) => data.state?.apps.some((a) => a.slug === s && a.feedback)).length ?? 0));

  const nameOf = (slug: string) => data.state?.apps.find((a) => a.slug === slug)?.name ?? slug;
  const isOpen = (item: FeedbackItem) => item.status === 'new' || item.status === 'planned';
  const inShow = (item: FeedbackItem, s: Show) => (s === 'all' ? true : s === 'open' ? isOpen(item) : s === 'closed' ? !isOpen(item) : item.status === s);
  function matches(item: FeedbackItem) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if (q === `#${item.id}`) return true;
    return item.apps.some((a) => a.includes(q) || nameOf(a).toLowerCase().includes(q)) || item.note.toLowerCase().includes(q) || item.reports.some((r) => r.text.toLowerCase().includes(q));
  }
  const shown = $derived(items.filter((item) => inShow(item, show) && (kind === 'all' || item.kind === kind) && matches(item)));
  const count = (s: Show) => items.filter((item) => inShow(item, s)).length;
  const showOptions = $derived(
    (['open', 'new', 'planned', 'closed', 'all'] as Show[]).map((value) => ({ value, label: `${t(`feedback.show.${value}` as MessageKey)} ${count(value)}` })),
  );
  const mergingItem = $derived(items.find((item) => item.id === merging));

  let ask = 0;
  async function load() {
    // Only the newest question's answer counts: one from before a change would undo it on screen.
    const mine = ++ask;
    try {
      const got = await getFeedback();
      if (mine !== ask) return;
      items = got.items;
      failed = false;
    } catch {
      if (mine === ask) failed = true;
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && !merging && void load(), 60_000);
    return () => clearInterval(timer);
  });

  async function act(run: () => Promise<unknown>, done?: string) {
    try {
      await run();
      if (done) toast(done);
    } catch (error) {
      if (!(error instanceof SignedOut)) toast(t('toast.failed'), { tone: 'bad' });
    }
    await load();
    data.refresh();
  }

  const setStatus = (item: FeedbackItem, status: FeedbackStatus) => act(() => updateFeedback(item.id, { status }));
  const setKind = (item: FeedbackItem, next: FeedbackKind) => act(() => updateFeedback(item.id, { kind: next }));
  const setNote = (item: FeedbackItem, note: string) => note !== item.note && act(() => updateFeedback(item.id, { note }), t('feedback.noteSaved'));
  function mergeInto(target: FeedbackItem) {
    const from = merging;
    merging = null;
    if (from == null) return;
    opened = target.id;
    void act(() => mergeFeedback(from, target.id), t('feedback.merged', { from, into: target.id }));
  }
  const split = (reportId: number) => act(() => splitFeedback(reportId), t('feedback.splitDone', { id: reportId }));
  function remove(event: MouseEvent, item: FeedbackItem) {
    if (doubled(event)) return;
    if (deleting !== item.id) {
      deleting = item.id;
      return;
    }
    deleting = null;
    opened = null;
    void act(() => deleteFeedback(item.id), t('feedback.deleted', { id: item.id }));
  }

  /** The items shown, as Markdown for an app's session: no contacts, no notes' authors. */
  function markdown() {
    const lines = [`Feedback from Dashboard, ${new Date().toISOString().slice(0, 10)}: ${shown.length} item(s).`, ''];
    for (const item of shown) {
      const times = item.reports.length > 1 ? `, reported ${item.reports.length}×` : '';
      lines.push(`- #${item.id} ${item.kind === 'bug' ? 'Bug' : 'Idea'} in ${item.apps.map(nameOf).join(', ')} (${item.status}${times})`);
      for (const r of item.reports) {
        const c = r.context;
        lines.push(`  - ${r.at.slice(0, 10)} · ${nameOf(r.app)} ${c.path} · ${[c.viewport, c.browser, c.lang, c.theme].filter(Boolean).join(' · ')}: ${r.text.replace(/\s*\n\s*/g, ' / ')}`);
        if (c.errors?.length) lines.push(`    - Errors: ${c.errors.join(' | ')}`);
      }
      if (item.note) lines.push(`  - Note: ${item.note.replace(/\s*\n\s*/g, ' / ')}`);
    }
    return lines.join('\n');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown());
      toast(tn('feedback.copied', shown.length));
    } catch {
      toast(t('feedback.copyFailed'), { tone: 'bad' });
    }
  }

  const firstLine = (text: string) => text.split('\n').find((l) => l.trim()) ?? text;
</script>

<div class="head">
  <div class="hd">
    <h1 class="h1">{t('nav.feedback')}</h1>
    <p class="sub">{t('feedback.sub')}</p>
  </div>
  <SwitchesLink href="/feedback/button" label={t('feedback.buttonLink')} count={t('feedback.buttonLinkCount', { shown: shownIn, all: withButton })} />
</div>

<div class="chips">
  <div class="scrollx"><ewo-segmented label={t('feedback.showLabel')} value={show} options={showOptions} onchange={(e) => ((show = e.detail.value as Show), (opened = null))}></ewo-segmented></div>
  <ewo-segmented
    label={t('feedback.kindLabel')}
    value={kind}
    options={[
      { value: 'all', label: t('feedback.both') },
      { value: 'bug', label: t('feedback.bugs') },
      { value: 'idea', label: t('feedback.ideas') },
    ]}
    onchange={(e) => (kind = e.detail.value as 'all' | FeedbackKind)}
  ></ewo-segmented>
</div>
<div class="tools">
  <ewo-field class="search" type="search" size="sm" nolabel label={t('feedback.search')} placeholder={t('feedback.search')} value={query} oninput={(e) => (query = e.detail.value)}></ewo-field>
  <ewo-button size="sm" disabled={!shown.length} onclick={copy}>{t('feedback.copy')}</ewo-button>
</div>

{#if mergingItem}
  <div class="warn merging" role="status">
    <span>{t('feedback.pick', { id: mergingItem.id })}</span>
    <ewo-button size="sm" variant="quiet" onclick={() => (merging = null)}>{t('feedback.cancel')}</ewo-button>
  </div>
{/if}

<section class="card">
  <div class="cardh"><span>{t('feedback.items')}</span><span class="n">{shown.length}</span></div>
  {#if failed && !items.length}
    <ewo-empty compact tone="bad" heading={t('feedback.failed')}>
      {t('load.failedHint')}
      <ewo-button slot="actions" size="sm" onclick={load}>{t('load.retry')}</ewo-button>
    </ewo-empty>
  {:else if loaded && !items.length}
    <ewo-empty compact heading={t('feedback.none')}>{t('feedback.noneBody')}</ewo-empty>
  {:else if loaded && !shown.length}
    <ewo-empty compact heading={t('feedback.noneHere')}>{t('feedback.noneHereBody')}</ewo-empty>
  {:else}
    <ul class="list">
      {#each shown as item (item.id)}
        {@const open = opened === item.id}
        <li class="it" class:open>
          <div class="line">
            <button type="button" class="row" aria-expanded={open} onclick={() => ((opened = open ? null : item.id), (deleting = null))}>
              <span class="kind"><ewo-badge size="sm" variant="soft" tone={item.kind === 'bug' ? 'bad' : 'info'}>{KIND[item.kind]}</ewo-badge></span>
              <span class="app">{item.apps.map(nameOf).join(' · ')}</span>
              <span class="txt">{firstLine(item.reports[0].text)}</span>
              <span class="meta">
                {#if item.reports.length > 1}<span class="times" title={tn('feedback.times', item.reports.length)}>×{item.reports.length}</span>{/if}
                <ewo-badge size="sm" variant="outline" tone={TONE[item.status]}>{STATUS[item.status]}</ewo-badge>
                <span class="when">{when(item.last)}</span>
              </span>
            </button>
            {#if merging && merging !== item.id}
              <ewo-button class="here" size="sm" onclick={() => mergeInto(item)}>{t('feedback.mergeHere', { id: item.id })}</ewo-button>
            {/if}
          </div>
          {#if open}
            <div class="detail">
              {#each item.reports as report, i (report.id)}
                <article class="report">
                  <p class="text">{report.text}</p>
                  <p class="ctx">
                    <span>#{report.id}</span>
                    <span>{when(report.at)}</span>
                    <span>{nameOf(report.app)}{report.context.path !== '/' ? ` ${report.context.path}` : ''}</span>
                    {#each [report.context.viewport, report.context.browser, report.context.lang, report.context.theme].filter(Boolean) as part}<span>{part}</span>{/each}
                  </p>
                  {#if report.contact}<p class="contact">{t('feedback.contact')}: {report.contact}</p>{/if}
                  {#if report.context.errors?.length}
                    <ul class="errs" aria-label={t('feedback.errors')}>
                      {#each report.context.errors as error}<li>{error}</li>{/each}
                    </ul>
                  {/if}
                  {#if i > 0}
                    <ewo-button size="sm" variant="quiet" onclick={() => split(report.id)}>{t('feedback.split')}</ewo-button>
                  {/if}
                </article>
              {/each}
              <div class="edit">
                <div class="pair">
                  <span class="lab">{t('feedback.status')}</span>
                  <ewo-segmented
                    label={t('feedback.status')}
                    value={item.status}
                    options={(['new', 'planned', 'done', 'wont'] as FeedbackStatus[]).map((value) => ({ value, label: STATUS[value] }))}
                    onchange={(e) => setStatus(item, e.detail.value as FeedbackStatus)}
                  ></ewo-segmented>
                </div>
                <div class="pair">
                  <span class="lab">{t('feedback.kind')}</span>
                  <ewo-segmented
                    label={t('feedback.kind')}
                    value={item.kind}
                    options={(['bug', 'idea'] as FeedbackKind[]).map((value) => ({ value, label: KIND[value] }))}
                    onchange={(e) => setKind(item, e.detail.value as FeedbackKind)}
                  ></ewo-segmented>
                </div>
                <ewo-field multiline autogrow rows={2} maxlength={2000} label={t('feedback.note')} hint={t('feedback.noteHint')} value={item.note} onchange={(e) => setNote(item, e.detail.value)}></ewo-field>
                <div class="acts">
                  <ewo-button size="sm" variant="quiet" disabled={items.length < 2} onclick={() => ((merging = item.id), (opened = null))}>{t('feedback.merge')}</ewo-button>
                  <ewo-button size="sm" variant={deleting === item.id ? 'danger' : 'quiet'} onclick={(e) => remove(e, item)}>{deleting === item.id ? t('feedback.deleteSure') : t('feedback.delete')}</ewo-button>
                </div>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px 24px;
  }
  .head > .hd {
    flex: 1 1 320px;
    min-width: 0;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .search {
    flex: 1;
    max-width: 360px;
  }
  .merging {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    position: sticky;
    top: 8px;
    z-index: 5;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .it + .it {
    border-top: 1px solid var(--ewo-line);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-right: 12px;
  }
  .row {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: 64px minmax(90px, 140px) minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 11px 16px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: -2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .row:hover {
      background: var(--ewo-fill);
    }
  }
  .open .row {
    background: var(--ewo-fill);
  }
  .app {
    font-weight: 600;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .txt {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ewo-fg-2);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 10px;
    justify-content: flex-end;
  }
  .times {
    font: 600 12px/1 var(--ewo-mono);
    color: var(--ewo-fg);
  }
  .when {
    font-size: 12px;
    color: var(--ewo-fg-3);
    min-width: 92px;
    text-align: right;
    white-space: nowrap;
  }
  .detail {
    display: grid;
    gap: 14px;
    padding: 4px 16px 18px;
    background: var(--ewo-fill);
  }
  .report {
    display: grid;
    gap: 6px;
    justify-items: start;
    padding: 12px 14px;
    border: 1px solid var(--ewo-line);
    border-radius: var(--ewo-r-sm);
    background: var(--ewo-bg-raised);
  }
  .text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.5;
    max-width: 75ch;
  }
  .ctx {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font: 12px/1.4 var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .contact {
    font-size: 13px;
    color: var(--ewo-fg-2);
    overflow-wrap: anywhere;
  }
  .errs {
    margin: 0;
    padding-left: 18px;
    font: 12px/1.45 var(--ewo-mono);
    color: var(--ewo-bad);
    overflow-wrap: anywhere;
  }
  .edit {
    display: grid;
    gap: 12px;
  }
  .pair {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 14px;
  }
  .lab {
    font-size: 12px;
    font-weight: 600;
    color: var(--ewo-fg-2);
    min-width: 52px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  @media (max-width: 759px) {
    .row {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas: 'kind app meta' 'txt txt txt';
      gap: 6px 10px;
      padding: 12px 14px;
    }
    .kind {
      grid-area: kind;
    }
    .app {
      grid-area: app;
    }
    .meta {
      grid-area: meta;
      gap: 8px;
    }
    .txt {
      grid-area: txt;
      white-space: normal;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .when {
      min-width: 0;
    }
    .meta ewo-badge {
      display: none;
    }
    .line {
      flex-wrap: wrap;
      padding-right: 0;
    }
    .here {
      margin: 0 14px 12px;
    }
    .detail {
      padding: 4px 12px 16px;
    }
    .tools {
      flex-wrap: wrap;
    }
    .search {
      flex-basis: 180px;
      max-width: none;
    }
  }
</style>
