<!--
  The first page: a strip of figures (up, changed, manifests, the last deploy), then every app by
  group, each with its state, how many of its values are set here and its last release note.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { day, tx } from '../lib/describe.ts';
  import { t, tn } from '../lib/i18n/index.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  let filter = $state('all');

  const s = $derived(data.state!);
  const changed = (scope: string) => Object.keys(data.values(scope)).length;
  const groups = $derived([
    ...s.groups.map((g) => ({ id: g.id, label: tx(g.label, g.id), short: tx(g.short ?? g.label, g.id) })),
    ...(s.apps.some((a) => a.group === 'other') ? [{ id: 'other', label: t('group.other'), short: t('group.other') }] : []),
  ]);
  const scopes = $derived(['family', ...s.apps.map((a) => a.slug)].map(changed));
  const total = $derived(scopes.reduce((sum, n) => sum + n, 0));
  const places = $derived(scopes.filter(Boolean).length);
  const known = $derived(s.apps.filter((a) => s.ops[a.slug]?.status));
  const up = $derived(known.filter((a) => s.ops[a.slug]?.status === 'up').length);
  const announced = $derived(s.apps.filter((a) => a.manifest).length);
  const latest = $derived(
    s.apps
      .filter((a) => s.ops[a.slug]?.deploy)
      .sort((a, b) => s.ops[b.slug].deploy!.at.localeCompare(s.ops[a.slug].deploy!.at))[0],
  );
</script>

<div class="hd">
  <h1 class="h1">{t('nav.overview')}</h1>
  <p class="sub">{t('overview.sub', { count: s.apps.length })}</p>
</div>

<div class="strip">
  <div class="kv">
    <span class="k">{t('overview.up')}</span>
    <b class="v">{known.length ? t('overview.of', { n: up, all: known.length }) : '–'}</b>
    <span class="x">{known.length ? t('overview.fromPulse') : t('overview.noPulse')}</span>
  </div>
  <div class="kv">
    <span class="k">{t('overview.changed')}</span>
    <b class="v">{total}</b>
    <span class="x">{total ? tn('overview.places', places) : t('overview.allBuiltIn')}</span>
  </div>
  <div class="kv">
    <span class="k">{t('overview.manifests')}</span>
    <b class="v">{t('overview.of', { n: announced, all: s.apps.length })}</b>
    <span class="x">{t('overview.announced')}</span>
  </div>
  <div class="kv">
    <span class="k">{t('overview.lastDeploy')}</span>
    <b class="v">{latest?.name ?? '–'}</b>
    <span class="x">{latest ? day(s.ops[latest.slug].deploy!.at) : t('overview.noPulse')}</span>
  </div>
</div>

<div class="scrollx">
  <ewo-segmented label={t('overview.show')} value={filter} options={[{ value: 'all', label: t('overview.all') }, ...groups.map((g) => ({ value: g.id, label: g.short }))]} onchange={(e) => (filter = e.detail.value)}></ewo-segmented>
</div>

<div class="flow roomy">
{#each groups.filter((g) => filter === 'all' || filter === g.id) as group (group.id)}
  {@const apps = s.apps.filter((a) => a.group === group.id)}
  {#if apps.length}
    <section class="card">
      <h2 class="cardh"><span>{group.label}</span><span class="n">{apps.length}</span></h2>
      <div class="rows">
        {#each apps as app (app.slug)}
          {@const n = changed(app.slug)}
          {@const ops = s.ops[app.slug]}
          <a class="row" href="/apps/{app.slug}" onclick={router.follow}>
            <AppIcon slug={app.slug} name={app.name} />
            <span class="nm"><b>{app.name}</b><small>{app.host}</small></span>
            <span class="st">
              {#if ops?.status === 'up'}<ewo-badge size="sm" tone="ok" variant="plain">{t('status.up')}</ewo-badge>
              {:else if ops?.status === 'down'}<ewo-badge size="sm" tone="bad" variant="plain">{t('status.down')}</ewo-badge>{/if}
            </span>
            <span class="cnt">
              {#if !app.manifest}<ewo-badge size="sm" variant="plain" tone="unknown" nodot>{t('overview.noManifest')}</ewo-badge>
              {:else if n}<ewo-badge size="sm" variant="soft" nodot>{t('overview.nChanged', { count: n })}</ewo-badge>
              {:else}<ewo-badge size="sm" variant="plain" nodot>{t('source.builtIn')}</ewo-badge>{/if}
            </span>
            <span class="dp"><time>{ops?.deploy ? day(ops.deploy.at) : '–'}</time><span class="note">{ops?.deploy?.note ?? t('overview.noNote')}</span></span>
          </a>
        {/each}
      </div>
    </section>
  {/if}
{/each}
</div>

<style>
  .strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    background: var(--ewo-bg-raised);
    border: 1px solid var(--ewo-line);
    border-radius: var(--ewo-r-sm);
  }
  .kv {
    padding: 12px 16px;
    display: grid;
    gap: 2px;
    border-left: 1px solid var(--ewo-line);
    min-width: 0;
  }
  .kv:first-child {
    border-left: 0;
  }
  .k {
    font: 500 10.5px/1.2 var(--ewo-mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ewo-fg-3);
  }
  .v {
    font-size: 18px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .x {
    font-size: 12px;
    color: var(--ewo-fg-2);
  }
  .scrollx {
    overflow-x: auto;
    scrollbar-width: none;
    margin-inline: -4px;
    padding: 4px;
  }
  .scrollx::-webkit-scrollbar {
    display: none;
  }
  .rows {
    display: grid;
  }
  .row {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 56px 120px minmax(0, 1.5fr);
    gap: 14px;
    align-items: center;
    border-top: 1px solid var(--ewo-line);
    padding: 9px 16px;
    min-width: 0;
    text-decoration: none;
  }
  .row:first-child {
    border-top: 0;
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
  .nm {
    display: grid;
    min-width: 0;
  }
  .nm b {
    font-weight: 600;
  }
  .nm small {
    color: var(--ewo-fg-3);
    font-size: 12px;
  }
  .nm b,
  .nm small,
  .note {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .dp {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    gap: 8px;
    font-size: 12.5px;
    color: var(--ewo-fg-2);
    min-width: 0;
  }
  .dp time {
    color: var(--ewo-fg-3);
    font-size: 11.5px;
    padding-top: 1px;
  }
  @media (max-width: 759px) {
    .strip {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .kv:nth-child(3) {
      border-left: 0;
    }
    .kv:nth-child(n + 3) {
      border-top: 1px solid var(--ewo-line);
    }
    .row {
      grid-template-columns: 28px minmax(0, 1fr) auto;
      row-gap: 3px;
      padding: 9px 12px;
    }
    .st {
      display: none;
    }
    .dp {
      grid-column: 2 / -1;
      grid-template-columns: 44px minmax(0, 1fr);
    }
  }
</style>
