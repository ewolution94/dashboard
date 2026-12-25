<!--
  The apps' script errors (plans/error-inbox.md in the workspace; the design is
  plans/error-inbox/final.html): the deploys that broke something on top, each with its release note
  and the errors on its pages the day before → since, then the groups, open ones first. A deploy
  filters the groups to those that began after it. A group opens in place: what happened, its day
  chart with the deploy as a dashed line (or its week by three hours), the stack, the last
  occurrences, the facts, a bug report that matches, status and note. "Copy for a session" puts the
  groups shown on the clipboard as Markdown for an app's Claude session.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import { getError, getErrors, ignoreLike, updateError, type Deploy, type ErrorDetail, type ErrorGroup, type ErrorStatus } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { when } from '../lib/describe.ts';
  import { locale, t, tn, type MessageKey } from '../lib/i18n/index.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { doubled } from '../lib/press.ts';
  import { SignedOut } from '../lib/session.ts';
  import SwitchesLink from './SwitchesLink.svelte';

  type Show = 'open' | 'new' | 'seen' | 'closed' | 'all';
  type Range = '24h' | '7d' | '30d';
  const H = 3600_000;
  const DAY = 24 * H;
  const RANGE: Record<Range, number> = { '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY };

  let groups = $state.raw<ErrorGroup[]>([]);
  let deploys = $state.raw<Deploy[]>([]);
  let loaded = $state(false);
  let failed = $state(false);
  let show = $state<Show>('open');
  let range = $state<Range>('7d');
  let query = $state('');
  let picked = $state<string | null>(null);
  let allDeploys = $state(false);
  let opened = $state<number | null>(null);
  let detail = $state.raw<ErrorDetail | null>(null);
  /** The opened group's details didn't come. */
  let unread = $state(false);
  let ignoring = $state<number | null>(null);
  let now = $state(Date.now());

  const nameOf = (slug: string) => data.state?.apps.find((a) => a.slug === slug)?.name ?? slug;
  const withScript = $derived(data.state?.apps.filter((a) => a.feedback) ?? []);
  const reportsOn = $derived(withScript.filter((a) => data.state?.errorsOn?.includes(a.slug)).length);
  const keyOf = (d: Deploy) => `${d.app}@${d.at}`;

  // ── time ──
  const ms = (iso: string) => new Date(iso).getTime();
  const clock = (iso: string | number) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const unit = (n: number, u: 'minute' | 'hour' | 'day') => new Intl.NumberFormat(locale(), { style: 'unit', unit: u, unitDisplay: 'short' }).format(n);
  function span(gap: number) {
    const m = Math.max(1, Math.round(gap / 60_000));
    if (m < 60) return unit(m, 'minute');
    if (m < 48 * 60) return m % 60 && m < 10 * 60 ? `${unit(Math.floor(m / 60), 'hour')} ${unit(m % 60, 'minute')}` : unit(Math.round(m / 60), 'hour');
    return unit(Math.round(m / 1440), 'day');
  }
  /** "14:02" today, "Sun" this week, "28 Nov" before: the short form for a deploy in a line of them. */
  function short(iso: string) {
    const d = new Date(iso);
    if (d.toDateString() === new Date(now).toDateString()) return clock(iso);
    if (now - d.getTime() < 6 * DAY) return d.toLocaleDateString(locale(), { weekday: 'short' });
    return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  }
  const rangeWords = $derived(t(`errors.range.${range}` as MessageKey));

  // ── groups and deploys ──
  const isOpen = (g: ErrorGroup) => g.status === 'new' || g.status === 'regressed' || g.status === 'seen';
  const isNew = (g: { status: ErrorStatus }) => g.status === 'new' || g.status === 'regressed';
  const inShow = (g: ErrorGroup, s: Show) => (s === 'all' ? true : s === 'open' ? isOpen(g) : s === 'new' ? isNew(g) : s === 'seen' ? g.status === 'seen' : !isOpen(g));
  const inRange = (g: ErrorGroup) => now - ms(g.lastAt) <= RANGE[range];
  /** When the group began, or came back: the moment a deploy is looked for before. */
  const anchor = (g: ErrorGroup) => (g.status === 'regressed' && g.regressedAt ? g.regressedAt : g.firstAt);
  /** The app's last deploy before the group began (or came back), if that was within a day. */
  function afterOf(g: ErrorGroup): Deploy | undefined {
    const at = ms(anchor(g));
    return deploys.filter((d) => d.app === g.app && d.ok && ms(d.at) <= at && at - ms(d.at) <= DAY).sort((a, b) => ms(b.at) - ms(a.at))[0];
  }
  const after = $derived(new Map(groups.map((g) => [g.id, afterOf(g)])));
  type Verdict = { label: string; tone: 'bad' | 'info' | 'ok' | 'neutral'; broke: boolean };
  function verdict(d: Deploy): Verdict {
    if (!d.ok) return { label: t('errors.failedDeploy'), tone: 'bad', broke: true };
    const began = groups.filter((g) => after.get(g.id) === d);
    if (began.some((g) => g.status === 'regressed')) return { label: t('errors.cameBack'), tone: 'bad', broke: true };
    if (began.length) return { label: t('errors.newGroups', { count: began.length }), tone: 'info', broke: true };
    return { label: t('errors.clean'), tone: 'ok', broke: false };
  }
  const inWindow = $derived(deploys.filter((d) => now - ms(d.at) <= RANGE[range]).map((d) => ({ d, v: verdict(d) })));
  const broke = $derived(inWindow.filter((x) => x.v.broke));
  const pickedDeploy = $derived(deploys.find((d) => keyOf(d) === picked));

  function matches(g: ErrorGroup) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [g.app, nameOf(g.app), g.message, g.fn ?? '', g.file ?? '', g.note].some((x) => x.toLowerCase().includes(q));
  }
  const pool = $derived(groups.filter((g) => inRange(g) && (!pickedDeploy || after.get(g.id) === pickedDeploy)));
  const shown = $derived(pool.filter((g) => inShow(g, show) && matches(g)));
  const count = (s: Show) => pool.filter((g) => inShow(g, s)).length;
  const showOptions = $derived((['open', 'new', 'seen', 'closed', 'all'] as Show[]).map((value) => ({ value, label: `${t(`errors.show.${value}` as MessageKey)} ${count(value)}` })));

  const STATUS = $derived({
    new: t('errors.status.new'),
    seen: t('errors.status.seen'),
    fixed: t('errors.status.fixed'),
    ignored: t('errors.status.ignored'),
    regressed: t('errors.status.regressed'),
  } satisfies Record<ErrorStatus, string>);
  const BADGE: Record<ErrorStatus, { tone: 'bad' | 'info' | 'neutral' | 'ok' | 'unknown'; variant: 'soft' | 'outline' | 'plain' }> = {
    regressed: { tone: 'bad', variant: 'soft' },
    new: { tone: 'info', variant: 'soft' },
    seen: { tone: 'neutral', variant: 'outline' },
    fixed: { tone: 'ok', variant: 'outline' },
    ignored: { tone: 'unknown', variant: 'outline' },
  };

  // ── charts ──
  /** Errors per local day, the last seven, today last. */
  function week(g: ErrorGroup) {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const start = today.getTime() - 6 * DAY;
    const bins = new Array(7).fill(0);
    for (const [hour, n] of g.hours) {
      const i = Math.floor((ms(hour) - start) / DAY);
      if (i >= 0 && i < 7) bins[i] += n;
    }
    return bins;
  }
  const height = (x: number, max: number, least: number) => (x ? `${Math.max(least, Math.round((x / Math.max(1, max)) * 100))}%` : '0');

  type Chart = { kind: 'day'; bins: number[]; from: number; to: number; deploy: Deploy; x: number; ticks: string[] } | { kind: 'week'; bins: number[]; ticks: string[] };
  function chartOf(d: ErrorDetail, deploy: Deploy | undefined): Chart {
    if (deploy) {
      const at = ms(deploy.at);
      const last = d.times.reduce((m, [iso]) => Math.max(m, ms(iso) <= at + 22 * H ? ms(iso) : 0), at + H);
      const from = new Date(at - 2 * H);
      from.setMinutes(0, 0, 0);
      let to = Math.max(at + H, Math.min(Math.ceil((last + 30 * 60_000) / H) * H, Math.ceil(now / (15 * 60_000)) * 15 * 60_000));
      if (to - from.getTime() > 16 * H) to = from.getTime() + 16 * H;
      const n = Math.round((to - from.getTime()) / (15 * 60_000));
      const bins = new Array(n).fill(0);
      for (const [iso, c] of d.times) {
        const i = Math.floor((ms(iso) - from.getTime()) / (15 * 60_000));
        if (i >= 0 && i < n) bins[i] += c;
      }
      const ticks = Array.from({ length: 5 }, (_, i) => clock(from.getTime() + ((to - from.getTime()) * i) / 4));
      return { kind: 'day', bins, from: from.getTime(), to, deploy, x: ((at - from.getTime()) / (to - from.getTime())) * 100, ticks };
    }
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const start = today.getTime() - 6 * DAY;
    const bins = new Array(56).fill(0);
    for (const [iso, c] of d.times) {
      const i = Math.floor((ms(iso) - start) / (3 * H));
      if (i >= 0 && i < 56) bins[i] += c;
    }
    const ticks = Array.from({ length: 7 }, (_, i) => new Date(start + i * DAY).toLocaleDateString(locale(), { weekday: 'short' }));
    return { kind: 'week', bins, ticks };
  }

  // ── reading a group ──
  function lede(d: ErrorDetail, deploy: Deploy | undefined) {
    const parts: string[] = [];
    if (d.status === 'regressed' && d.regressedAt) {
      parts.push(deploy ? t('errors.ledeBack', { time: clock(d.regressedAt), gap: span(ms(d.regressedAt) - ms(deploy.at)), deploy: clock(deploy.at) }) : t('errors.ledeBackNoDeploy', { time: when(d.regressedAt) }));
      if (d.fixedAt) parts.push(t('errors.ledeFixed', { when: when(d.fixedAt) }));
    } else if (deploy) {
      parts.push(t('errors.ledeDeploy', { time: clock(d.firstAt), gap: span(ms(d.firstAt) - ms(deploy.at)), deploy: clock(deploy.at) }));
    } else {
      parts.push(d.count === 1 ? t('errors.ledeOnce', { when: when(d.firstAt) }) : t('errors.ledeSince', { when: when(d.firstAt) }));
    }
    return parts;
  }
  function more(d: ErrorDetail) {
    const parts: string[] = [];
    if (d.facts.online != null && d.facts.total) {
      const offline = 1 - d.facts.online / d.facts.total;
      if (offline >= 0.5) parts.push(t('errors.ledeOffline', { pct: Math.round(offline * 100) }));
    }
    if (d.type === 'chunk') parts.push(t('errors.ledeChunk'));
    return parts.join(' ');
  }
  /** The stack as it reads in a console, the app's own frames only (others as one line each). */
  function where(d: ErrorDetail) {
    const frames = d.occurrences.find((o) => o.frames?.length)?.frames ?? [];
    if (!frames.length) return '';
    const width = Math.max(...frames.map((f) => (f.fn ?? '(anonymous)').length));
    return [d.message, ...frames.map((f) => (f.file.startsWith('/') ? `  at ${(f.fn ?? '(anonymous)').padEnd(width)}  ${f.file.slice(1)}${f.line != null ? `:${f.line}:${f.col ?? 0}` : ''}` : `  … ${f.file}`))].join('\n');
  }
  const list = (pairs: [string, number][], label = (s: string) => s) => pairs.map(([k, n]) => `${label(k)} ${n}`).join(' · ');
  const width = (viewport?: string) => (viewport ? `${viewport.split('×')[0]} px` : '');
  const screen = (s: string) => t(`errors.screen.${s}` as MessageKey);

  // ── loading and changing ──
  let ask = 0;
  async function load() {
    // Only the newest question's answer counts: one from before a change would undo it on screen.
    const mine = ++ask;
    try {
      const body = await getErrors();
      if (mine !== ask) return;
      groups = body.groups;
      deploys = body.deploys;
      now = Date.now();
      failed = false;
    } catch {
      if (mine === ask) failed = true;
    } finally {
      loaded = true;
    }
  }
  async function open(g: ErrorGroup) {
    ignoring = null;
    if (opened === g.id) {
      opened = null;
      return;
    }
    opened = g.id;
    await read(g.id);
  }
  async function read(id: number) {
    detail = null;
    unread = false;
    try {
      const d = await getError(id);
      if (opened === id) detail = d;
    } catch {
      if (opened === id) unread = true;
    }
  }
  async function act(run: () => Promise<unknown>, done?: string) {
    try {
      await run();
      if (done) toast(done);
    } catch (error) {
      if (!(error instanceof SignedOut)) toast(t('toast.failed'), { tone: 'bad' });
    }
    await load();
    const id = opened;
    if (id != null) {
      const d = await getError(id).catch(() => null);
      // Another group may be open by now.
      if (d && opened === id) detail = d;
    }
    data.refresh();
  }
  const setStatus = (g: ErrorGroup, status: ErrorStatus) => status !== 'regressed' && status !== g.status && act(() => updateError(g.id, { status }));
  const setNote = (g: ErrorGroup, note: string) => note !== g.note && act(() => updateError(g.id, { note }), t('errors.noteSaved'));
  function ignoreAll(event: MouseEvent, g: ErrorGroup) {
    if (doubled(event)) return;
    if (ignoring !== g.id) {
      ignoring = g.id;
      return;
    }
    ignoring = null;
    void act(async () => {
      const { groups: n } = await ignoreLike(g.id);
      toast(tn('errors.ignoredLike', n));
    });
  }

  onMount(() => {
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => clearInterval(timer);
  });

  // ── Copy for a session ──
  function markdown(list: ErrorGroup[]) {
    const lines = [`Script errors from Dashboard, ${new Date().toISOString().slice(0, 10)}: ${list.length} group(s).`, ''];
    for (const g of list) {
      const browsers = new Map<string, number>();
      for (const o of g.occurrences) if (o.browser) browsers.set(o.browser, (browsers.get(o.browser) ?? 0) + o.count);
      const deploy = after.get(g.id);
      const top = [g.fn, g.file].filter(Boolean).join(' in ');
      lines.push(`- ${nameOf(g.app)}: ${g.message}${top ? ` (${top})` : ''}, ×${g.count}, ${g.status}, first ${g.firstAt.slice(0, 16).replace('T', ' ')} UTC, last ${g.lastAt.slice(0, 16).replace('T', ' ')} UTC${deploy ? `, after the deploy at ${deploy.at.slice(0, 16).replace('T', ' ')} UTC (${deploy.notes.join(' ') || 'no release note'})` : ''}`);
      if (browsers.size) lines.push(`  - Browsers: ${[...browsers].map(([b, n]) => `${b} ${n}`).join(', ')}`);
      const frames = g.occurrences.find((o) => o.frames?.length)?.frames?.filter((f) => f.file.startsWith('/')) ?? [];
      if (frames.length) lines.push(`  - Stack: ${frames.map((f) => `${f.fn ?? '(anonymous)'} ${f.file}:${f.line ?? 0}:${f.col ?? 0}`).join(' < ')}`);
      if (g.note) lines.push(`  - Note: ${g.note.replace(/\s*\n\s*/g, ' / ')}`);
    }
    return lines.join('\n');
  }
  async function copy(list: ErrorGroup[]) {
    try {
      await navigator.clipboard.writeText(markdown(list));
      toast(tn('errors.copied', list.length));
    } catch {
      toast(t('errors.copyFailed'), { tone: 'bad' });
    }
  }
</script>

<div class="head">
  <div class="hd">
    <h1 class="h1">{t('nav.errors')}</h1>
    <p class="sub">
      {t('errors.sub')}
      {#if inWindow.length}{broke.length ? tn('errors.subDeploys', broke.length, { all: inWindow.length }) : t('errors.subClean')}{/if}
    </p>
  </div>
  <SwitchesLink href="/errors/reports" label={t('errors.reportsLink')} count={t('errors.reportsLinkCount', { on: reportsOn, all: withScript.length })} />
</div>

<section class="card" aria-label={t('errors.deploys')}>
  <div class="cardh">
    <span>{t('errors.deploys')}</span>
    <span class="n">{tn('errors.deployCount', inWindow.length, { range: rangeWords })}</span>
    {#if inWindow.some((x) => !x.v.broke)}
      <button type="button" class="lnk" onclick={() => (allDeploys = !allDeploys)}>{allDeploys ? t('errors.onlyBroke') : t('errors.showAllDeploys')}</button>
    {/if}
  </div>
  {#if !inWindow.length}
    <p class="clean">{loaded && !deploys.length ? t('errors.noCensus') : t('errors.noDeploys', { range: rangeWords })}</p>
  {:else}
    <div class="deps">
      {#each inWindow.filter((x) => allDeploys || x.v.broke) as { d, v } (keyOf(d))}
        <button
          type="button"
          class="dep"
          aria-pressed={picked === keyOf(d)}
          onclick={() => ((picked = picked === keyOf(d) ? null : keyOf(d)), (show = picked ? 'all' : 'open'), (opened = null))}
        >
          <span class="when">{when(d.at)}</span>
          <span class="what"><b>{nameOf(d.app)}</b>{d.notes.join(' ')}</span>
          <span class="vb"><ewo-badge size="sm" variant={v.broke ? 'soft' : 'plain'} tone={v.tone}>{v.label}</ewo-badge></span>
          <span class="ba" title={t('errors.beforeSince')}>{d.before} → {d.since}</span>
        </button>
      {/each}
    </div>
    {#if !allDeploys && inWindow.some((x) => !x.v.broke)}
      <p class="clean"><b>{t('errors.clean')}:</b> {inWindow.filter((x) => !x.v.broke).map(({ d }) => `${nameOf(d.app)} ${short(d.at)}`).join(' · ')}</p>
    {/if}
  {/if}
</section>

<div class="tools">
  <div class="l">
    <div class="scrollx"><ewo-segmented label={t('errors.showLabel')} value={show} options={showOptions} onchange={(e) => ((show = e.detail.value as Show), (opened = null))}></ewo-segmented></div>
    <ewo-segmented
      label={t('errors.rangeLabel')}
      value={range}
      options={(['24h', '7d', '30d'] as Range[]).map((value) => ({ value, label: t(`errors.range.${value}` as MessageKey) }))}
      onchange={(e) => (range = e.detail.value as Range)}
    ></ewo-segmented>
  </div>
</div>
<div class="tools">
  <div class="l">
    <ewo-field class="search" type="search" size="sm" nolabel label={t('errors.search')} placeholder={t('errors.search')} value={query} oninput={(e) => (query = e.detail.value)}></ewo-field>
    {#if pickedDeploy}
      <span class="chip">
        <span>{t('errors.after')} <b>{nameOf(pickedDeploy.app)}</b> · {when(pickedDeploy.at)}</span>
        <ewo-button size="sm" variant="quiet" onclick={() => ((picked = null), (show = 'open'))}>{t('errors.clear')}</ewo-button>
      </span>
    {/if}
  </div>
  <ewo-button size="sm" disabled={!shown.length} onclick={() => copy(shown)}>{t('errors.copy')}</ewo-button>
</div>

<section class="card" aria-label={t('errors.groups')}>
  <div class="cardh"><span>{t('errors.groups')}</span><span class="n">{shown.length}</span></div>
  {#if failed && !groups.length}
    <ewo-empty compact tone="bad" heading={t('errors.failed')}>
      {t('load.failedHint')}
      <ewo-button slot="actions" size="sm" onclick={load}>{t('load.retry')}</ewo-button>
    </ewo-empty>
  {:else if loaded && !shown.length}
    {#if pool.filter(isOpen).length || show !== 'open' || pickedDeploy || query.trim()}
      <ewo-empty compact heading={t('errors.noneHere')}>{t('errors.noneHereBody')}</ewo-empty>
    {:else if reportsOn}
      <ewo-empty compact heading={t('errors.quiet', { range: rangeWords })}>{tn('errors.quietBody', reportsOn)}</ewo-empty>
    {:else}
      <ewo-empty compact heading={t('errors.nobody')}>
        {t('errors.nobodyBody')}
        <ewo-button slot="actions" size="sm" href="/errors/reports" onclick={router.to('/errors/reports')}>{t('errors.reports')}</ewo-button>
      </ewo-empty>
    {/if}
  {:else if loaded}
    <div class="gh" aria-hidden="true">
      <span>{t('errors.col.status')}</span><span>{t('errors.col.app')}</span><span>{t('errors.col.what')}</span><span>{t('errors.col.week')}</span><span class="r">{t('errors.col.count')}</span><span class="r">{t('errors.col.last')}</span>
    </div>
    <ul class="list">
      {#each shown as g (g.id)}
        {@const isOpened = opened === g.id}
        {@const deploy = after.get(g.id)}
        {@const bins = week(g)}
        {@const max = Math.max(...bins)}
        <li class="it" class:open={isOpened}>
          <button type="button" class="row" aria-expanded={isOpened} onclick={() => open(g)}>
            <span class="b"><ewo-badge size="sm" variant={BADGE[g.status].variant} tone={BADGE[g.status].tone}>{STATUS[g.status]}</ewo-badge></span>
            <span class="app">{nameOf(g.app)}</span>
            <span class="msg">
              <span class="m">{g.message}</span>
              <span class="fr">
                {#if g.fn}<i>{g.fn}</i>{/if}{#if g.fn && g.file}{' · '}{/if}{g.file?.replace(/^\/assets\//, '') ?? ''}{#if !g.fn && !g.file && g.type !== 'error'}{t(`errors.type.${g.type}` as MessageKey)}{/if}{#if deploy}{g.fn || g.file || g.type !== 'error' ? ' · ' : ''}{t('errors.afterDeploy', { time: short(deploy.at) })}{/if}
              </span>
            </span>
            <span class="sp">
              <span class="spark" aria-hidden="true">
                {#each bins as x, i (i)}<i class:z={!x} class:hot={x && isNew(g)} style:height={x ? height(x, max, 14) : '6%'}></i>{/each}
              </span>
              <span class="c2">×{g.count}</span>
            </span>
            <span class="cnt">{g.count}</span>
            <span class="last">{when(g.lastAt)}</span>
          </button>
          {#if isOpened}
            <div class="detail">
              {#if unread}
                <ewo-empty compact tone="bad" heading={t('errors.detailFailed')}>
                  <ewo-button slot="actions" size="sm" onclick={() => read(g.id)}>{t('load.retry')}</ewo-button>
                </ewo-empty>
              {:else if !detail}
                <p class="sub">{t('errors.loadingDetail')}</p>
              {:else}
                {@const chart = chartOf(detail, deploy)}
                {@const cmax = Math.max(...chart.bins)}
                {@const stack = where(detail)}
                <div class="stack">
                  <p class="lede"><b>{lede(detail, deploy).join(' ')}</b> {more(detail)}</p>
                  <div>
                    <div class="lab">{chart.kind === 'day' ? `${t('errors.chartDay')}, ${when(chart.deploy.at).replace(/\s*\d\d:\d\d$/, '')}` : t('errors.chartWeek')}</div>
                    <div class="chart" role="img" aria-label={`${detail.count} · ${chart.kind === 'day' ? t('errors.deployAt', { time: clock(chart.deploy.at) }) : t('errors.chartWeek')}`}>
                      {#each chart.bins as x, i (i)}<i class:s={!isNew(detail)} style:height={height(x, cmax, 4)}></i>{/each}
                      {#if chart.kind === 'day'}
                        {@const cut = Math.round((chart.x / 100) * chart.bins.length)}
                        {@const left = chart.bins.slice(0, cut).reduce((a, b) => a + b, 0) < chart.bins.slice(cut).reduce((a, b) => a + b, 0) ? chart.x > 18 : chart.x > 82}
                        <span class="dl" style:left={`${chart.x.toFixed(2)}%`}></span>
                        <span class="dn" class:l={left} style:left={left ? null : `calc(${chart.x.toFixed(2)}% + 8px)`} style:right={left ? `calc(${(100 - chart.x).toFixed(2)}% + 8px)` : null} style:max-width={`calc(${(left ? chart.x : 100 - chart.x).toFixed(2)}% - 12px)`}>
                          <span class="mono">{t('errors.deployAt', { time: clock(chart.deploy.at) })}</span><br />{chart.deploy.notes.join(' ')}
                        </span>
                      {/if}
                    </div>
                    <div class="axis">{#each chart.ticks as tick, i (i)}<span>{tick}</span>{/each}</div>
                  </div>
                  <div>
                    <div class="lab">{t('errors.where')}</div>
                    {#if stack}<pre class="where">{stack}</pre>{:else}<p class="hint">{t('errors.whereNone')}</p>{/if}
                  </div>
                  {#if detail.occurrences.length}
                    <div>
                      <div class="lab">{t('errors.lastOnes')}</div>
                      {#each detail.occurrences.slice(0, 6) as o, i (i)}
                        <div class="occ">
                          <span>{short(o.at) === clock(o.at) ? clock(o.at) : when(o.at)}</span>
                          <span>{o.path ?? ''}</span>
                          <span>{o.browser ?? ''}</span>
                          <span>{width(o.viewport)}</span>
                          <span>{o.openFor != null ? t('errors.open', { time: span(o.openFor) }) : ''}</span>
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
                <div class="stack">
                  <div class="facts">
                    {#if detail.facts.pages.length}<div><div class="lab">{t('errors.fact.pages')}</div>{list(detail.facts.pages)}</div>{/if}
                    {#if detail.facts.online != null}<div><div class="lab">{t('errors.fact.online')}</div>{t('errors.fact.onlineOf', { n: detail.facts.online, all: detail.facts.total })}</div>{/if}
                    {#if detail.facts.browsers.length}<div><div class="lab">{t('errors.fact.browsers')}</div>{#each detail.facts.browsers as [b, n], i (b)}{#if i}<br />{/if}{b} {n}{/each}</div>{/if}
                    {#if detail.facts.screens.length}<div><div class="lab">{t('errors.fact.screens')}</div>{list(detail.facts.screens, screen)}</div>{/if}
                    {#if detail.facts.openFor != null}<div><div class="lab">{t('errors.fact.openFor')}</div>{t('errors.fact.median', { time: span(detail.facts.openFor) })}</div>{/if}
                    {#if detail.facts.versions.length}<div><div class="lab">{t('errors.fact.version')}</div><span class="mono">{list(detail.facts.versions)}</span></div>{/if}
                  </div>
                  {#if detail.bug}
                    <div class="match">
                      <div class="lab">{t('errors.bug')}</div>
                      <a href="/feedback" onclick={router.follow}>#{detail.bug.id} · {detail.bug.text}</a>
                    </div>
                  {/if}
                  <div>
                    <div class="lab">{t('errors.status')}</div>
                    <ewo-segmented
                      label={t('errors.status')}
                      value={g.status === 'regressed' ? '' : g.status}
                      options={(['new', 'seen', 'fixed', 'ignored'] as ErrorStatus[]).map((value) => ({ value, label: STATUS[value] }))}
                      onchange={(e) => setStatus(g, e.detail.value as ErrorStatus)}
                    ></ewo-segmented>
                    {#if g.status === 'regressed'}<p class="hint regressed">{t('errors.regressedHint')}</p>{/if}
                  </div>
                  <ewo-field multiline autogrow rows={2} maxlength={2000} label={t('errors.note')} hint={t('errors.noteHint')} value={g.note} onchange={(e) => setNote(g, e.detail.value)}></ewo-field>
                  <div class="acts">
                    <ewo-button size="sm" onclick={() => copy([g])}>{t('errors.copy')}</ewo-button>
                    <ewo-button size="sm" variant={ignoring === g.id ? 'danger' : 'quiet'} onclick={(e) => ignoreAll(e, g)}>{ignoring === g.id ? t('errors.ignoreLikeSure', { app: nameOf(g.app) }) : t('errors.ignoreLike')}</ewo-button>
                  </div>
                </div>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
<p class="hint">{t('errors.kept')}</p>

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
  .mono {
    font-family: var(--ewo-mono);
    font-variant-numeric: tabular-nums;
  }
  .hint {
    font-size: 12px;
    color: var(--ewo-fg-2);
  }
  .regressed {
    margin-top: 6px;
  }
  .lnk {
    border: 0;
    background: none;
    padding: 0;
    color: var(--ewo-fg);
    text-decoration: underline;
    text-underline-offset: 2px;
    font: inherit;
    font-size: 12px;
    font-weight: 400;
    cursor: pointer;
  }
  .cardh > .lnk {
    margin-left: auto;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 16px;
    justify-content: space-between;
  }
  .tools .l {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    flex: 1 1 auto;
    min-width: 0;
  }
  .search {
    flex: 1 1 240px;
    max-width: 360px;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13px;
  }
  /* deploys */
  .dep {
    display: grid;
    grid-template-columns: 112px minmax(0, 1fr) 116px 92px;
    align-items: center;
    gap: 14px;
    width: 100%;
    padding: 10px 16px;
    border: 0;
    border-top: 1px solid var(--ewo-line);
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .deps > .dep:first-child {
    border-top: 0;
  }
  .dep[aria-pressed='true'] {
    background: var(--ewo-fill);
    box-shadow: inset 2px 0 0 var(--ewo-fg);
  }
  @media (hover: hover) and (pointer: fine) {
    .dep:hover {
      background: var(--ewo-fill);
    }
  }
  .dep .when {
    font: 12px/1.3 var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .dep .what {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ewo-fg-2);
  }
  .dep .what b {
    color: var(--ewo-fg);
    font-weight: 600;
    margin-right: 6px;
  }
  .dep .ba {
    font: 500 13px/1 var(--ewo-mono);
    text-align: right;
    white-space: nowrap;
  }
  .clean {
    margin: 0;
    padding: 10px 16px;
    border-top: 1px solid var(--ewo-line);
    color: var(--ewo-fg-3);
    font-size: 12.5px;
  }
  .cardh + .clean {
    border-top: 0;
  }
  .clean b {
    color: var(--ewo-fg-2);
    font-weight: 500;
  }
  /* groups */
  .gh,
  .row {
    display: grid;
    grid-template-columns: 92px 92px minmax(0, 1fr) 64px 48px 104px;
    align-items: center;
    gap: 14px;
    padding: 10px 16px;
  }
  .gh {
    font-size: 12px;
    color: var(--ewo-fg-3);
    border-bottom: 1px solid var(--ewo-line);
    padding-block: 7px;
  }
  .gh .r,
  .cnt {
    text-align: right;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .it + .it {
    border-top: 1px solid var(--ewo-line);
  }
  .row {
    width: 100%;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row:focus-visible,
  .dep:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: -2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .row:hover {
      background: var(--ewo-fill);
    }
  }
  .open > .row {
    background: var(--ewo-fill);
  }
  .app {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .msg {
    display: grid;
    min-width: 0;
  }
  .msg > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fr {
    font: 12px/1.4 var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .fr i {
    font-style: normal;
    color: var(--ewo-fg-2);
  }
  .cnt {
    font: 600 12.5px/1 var(--ewo-mono);
  }
  .last {
    font: 12px/1.3 var(--ewo-mono);
    color: var(--ewo-fg-3);
    text-align: right;
    white-space: nowrap;
  }
  .sp {
    display: block;
  }
  .spark {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 20px;
  }
  .spark i {
    flex: 1;
    border-radius: 1px;
    background: var(--ewo-fg-3);
    min-height: 1px;
  }
  .spark i.z {
    background: var(--ewo-line-strong);
  }
  .spark i.hot {
    background: var(--ewo-bad);
  }
  .c2 {
    display: none;
    font: 600 12.5px/1 var(--ewo-mono);
  }
  /* an open group */
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: 22px 28px;
    padding: 6px 16px 20px 122px;
    background: var(--ewo-fill);
  }
  .detail > .sub {
    grid-column: 1 / -1;
  }
  .stack {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    align-content: start;
    min-width: 0;
  }
  .lede {
    font-size: 14px;
    max-width: 62ch;
  }
  .lede b {
    font-weight: 600;
  }
  .lab {
    font-size: 12px;
    color: var(--ewo-fg-3);
    margin-bottom: 4px;
  }
  .chart {
    position: relative;
    height: 104px;
    display: flex;
    align-items: flex-end;
    gap: 2px;
    border-bottom: 1px solid var(--ewo-line-strong);
  }
  .chart i {
    flex: 1;
    border-radius: 1px 1px 0 0;
    background: var(--ewo-bad);
  }
  .chart i.s {
    background: var(--ewo-fg-3);
  }
  .dl {
    position: absolute;
    top: 0;
    bottom: -6px;
    border-left: 1.5px dashed var(--ewo-fg);
  }
  .dn {
    position: absolute;
    top: 0;
    width: 210px;
    font-size: 12px;
    line-height: 1.35;
  }
  .dn.l {
    text-align: right;
  }
  .axis {
    display: flex;
    justify-content: space-between;
    font: 11px/1 var(--ewo-mono);
    color: var(--ewo-fg-3);
    padding-top: 6px;
  }
  pre.where {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--ewo-r-xs);
    background: var(--ewo-bg-sunk);
    font: 12px/1.6 var(--ewo-mono);
    overflow-x: auto;
    white-space: pre;
  }
  .occ {
    display: grid;
    grid-template-columns: 64px 72px minmax(0, 1fr) 62px 84px;
    gap: 10px;
    font: 12px/1.4 var(--ewo-mono);
    padding: 6px 0;
    border-top: 1px solid var(--ewo-line);
  }
  .occ span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .occ span:nth-child(3),
  .occ span:nth-child(5) {
    color: var(--ewo-fg-2);
  }
  .facts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 20px;
    overflow-wrap: anywhere;
  }
  .match {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    border: 1px solid var(--ewo-line);
    border-radius: var(--ewo-r-sm);
    background: var(--ewo-bg-raised);
  }
  .match .lab {
    margin: 0;
  }
  .match a {
    font-size: 13px;
    color: inherit;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
      padding-left: 16px;
    }
  }
  @media (max-width: 759px) {
    .gh {
      display: none;
    }
    .row {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas: 'badge app last' 'msg msg msg' 'fr fr spark';
      gap: 4px 8px;
      padding: 11px 14px;
    }
    .b {
      grid-area: badge;
    }
    .app {
      grid-area: app;
    }
    .last {
      grid-area: last;
    }
    .msg {
      display: contents;
    }
    .m {
      grid-area: msg;
      white-space: normal;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .fr {
      grid-area: fr;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sp {
      grid-area: spark;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .spark {
      width: 52px;
      height: 14px;
    }
    .cnt {
      display: none;
    }
    .c2 {
      display: inline;
    }
    .dep {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: 'what badge' 'when ba';
      gap: 3px 10px;
      padding: 10px 14px;
    }
    .dep .what {
      grid-area: what;
    }
    .dep .vb {
      grid-area: badge;
      justify-self: end;
    }
    .dep .when {
      grid-area: when;
    }
    .dep .ba {
      grid-area: ba;
      font-size: 12px;
      color: var(--ewo-fg-3);
    }
    .detail {
      padding: 6px 14px 18px;
    }
    .occ {
      grid-template-columns: 52px minmax(0, 1fr) 58px;
    }
    .occ span:nth-child(2),
    .occ span:nth-child(5) {
      display: none;
    }
    .search {
      max-width: none;
    }
  }
</style>
