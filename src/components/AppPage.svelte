<!--
  One app: its state and host, its own settings by group, the family settings it takes, its flags,
  values left over from an older manifest, what the manifest got wrong, and its recent changes.
  Lists, picks and walls have pages of their own, linked at the top.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { getHistory, type AppInfo, type Keep, type Revision } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { FAMILY_KEYS, day, flagsOf, ownGroups, pagesOf, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { doubled } from '../lib/press.ts';
  import AppIcon from './AppIcon.svelte';
  import HistoryTable from './HistoryTable.svelte';
  import SettingRow from './SettingRow.svelte';

  let { app }: { app: AppInfo } = $props();

  const settings = $derived(app.manifest?.settings ?? {});
  const ops = $derived(data.state?.ops[app.slug]);
  const set = $derived(data.values(app.slug));
  const changed = $derived(Object.keys(set).length);
  const pages = $derived(pagesOf(app.manifest));
  const groups = $derived(ownGroups(app.manifest));
  const familyKeys = $derived(FAMILY_KEYS.filter((k) => k in settings));
  const flags = $derived(flagsOf(app.manifest));
  const orphans = $derived(Object.keys(set).filter((k) => !(k in settings)));

  // An app that isn't in the catalogue (a renamed or retired one, usually): Forget, asked twice.
  const KEEP: Record<Keep, 'app.keepRunning' | 'app.keepStarting' | 'app.keepValues'> = { running: 'app.keepRunning', starting: 'app.keepStarting', 'has-values': 'app.keepValues' };
  let sure = $state(false);
  let forgetting = $state(false);
  $effect(() => {
    void app.slug;
    sure = false;
  });
  async function forget(event: MouseEvent) {
    if (doubled(event)) return;
    if (!sure) {
      sure = true;
      return;
    }
    sure = false;
    forgetting = true;
    await data.forget(app.slug, app.name, () => router.go('/'));
    forgetting = false;
  }

  let recent = $state.raw<Revision[]>([]);
  let total = $state(0);
  let ask = 0;
  $effect(() => {
    void data.rev;
    const slug = app.slug;
    untrack(() => void load(slug));
  });
  async function load(slug: string) {
    const mine = ++ask;
    try {
      const res = await getHistory({ scope: slug, limit: 6 });
      if (mine !== ask) return;
      recent = res.items;
      total = res.total;
    } catch {
      if (mine === ask) recent = [];
    }
  }
</script>

<div class="apphd">
  <AppIcon slug={app.slug} name={app.name} size="big" />
  <div>
    <h1 class="h1">{app.name}</h1>
    <p class="sub">
      {#if ops?.status === 'up'}<ewo-badge size="sm" tone="ok" variant="plain">{t('status.up')}</ewo-badge>
      {:else if ops?.status === 'down'}<ewo-badge size="sm" tone="bad" variant="plain">{t('status.down')}</ewo-badge>{/if}
      <span>{app.host}{#if ops?.deploy}{' · '}{t('app.deployed', { day: day(ops.deploy.at) })}{/if}</span>
      {#if changed}<ewo-badge size="sm" variant="soft" nodot>{t('overview.nChanged', { count: changed })}</ewo-badge>{/if}
    </p>
  </div>
</div>

<div class="chips">
  {#if pages.length}
    <span class="links">
      {#each pages as page (page.id)}
        <ewo-button size="sm" href="/apps/{app.slug}/{page.id}" onclick={router.to(`/apps/${app.slug}/${page.id}`)}>{t('app.edit', { page: tx(page.title) })}</ewo-button>
      {/each}
    </span>
  {/if}
  <ewo-button size="sm" variant="quiet" href="https://{app.host}" target="_blank">
    {t('app.open', { host: app.host })}
    <span slot="end"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3h7v7M13 3L6.5 9.5M11 9.5V13H3V5h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
  </ewo-button>
</div>

{#if app.group === 'other'}
  <section class="card">
    <div class="cardh"><span>{t('app.unlisted')}</span></div>
    <div class="forget">
      <p class="hint">{t(app.keep ? KEEP[app.keep] : 'app.forgettable', { name: app.name })}</p>
      <div class="acts">
        {#if sure}<ewo-button size="sm" variant="quiet" onclick={() => (sure = false)}>{t('app.forgetCancel')}</ewo-button>{/if}
        <ewo-button size="sm" variant={sure ? 'danger' : undefined} disabled={app.keep || forgetting ? true : undefined} onclick={forget}>
          {sure ? t('app.forgetSure', { name: app.name }) : t('app.forget', { name: app.name })}
        </ewo-button>
      </div>
    </div>
  </section>
{/if}

{#if app.problems?.length}
  <div class="warn" role="note">
    <b>{t('app.problems')}</b>
    <ul>{#each app.problems as problem (problem)}<li>{problem}</li>{/each}</ul>
  </div>
{/if}

<div class="flow">
{#if !app.manifest}
  <section class="card">
    <div class="cardh"><span>{t('app.settings')}</span></div>
    <ewo-empty compact heading={t('app.noManifest')}>{t('app.noManifestBody', { name: app.name })}</ewo-empty>
  </section>
{:else}
  {#each groups as group (group.keys.join())}
    <section class="card">
      <div class="cardh"><span>{group.title ? tx(group.title) : t('app.own')}</span><span class="n">{group.keys.length}</span></div>
      {#each group.keys as key (key)}<SettingRow {app} {key} spec={settings[key]} />{/each}
    </section>
  {/each}
  {#if !groups.length && !pages.length}
    <section class="card">
      <div class="cardh"><span>{t('app.own')}</span><span class="n">0</span></div>
      <ewo-empty compact heading={t('app.noneOwn')}>{t('app.noneOwnBody', { name: app.name })}</ewo-empty>
    </section>
  {/if}

  {#if familyKeys.length}
    <section class="card">
      <div class="cardh"><span>{t('app.family')}</span><span class="n">{familyKeys.length}</span></div>
      {#each familyKeys as key (key)}<SettingRow {app} {key} spec={settings[key]} />{/each}
    </section>
  {/if}

  <section class="card">
    <div class="cardh"><span>{t('app.flags')}</span><span class="n">{flags.length}</span></div>
    {#if flags.length}
      {#each flags as key (key)}<SettingRow {app} {key} spec={settings[key]} />{/each}
    {:else}
      <ewo-empty compact heading={t('app.noFlags')}>{t('app.noFlagsBody', { name: app.name })}</ewo-empty>
    {/if}
  </section>
{/if}

{#if orphans.length}
  <section class="card">
    <div class="cardh"><span>{t('app.orphans')}</span><span class="n">{orphans.length}</span></div>
    <p class="hint pad">{t('app.orphansHint', { name: app.name })}</p>
    {#each orphans as key (key)}
      <div class="srow">
        <div class="sl2"><b class="mono">{key}</b><small class="mono">{JSON.stringify(set[key]).slice(0, 80)}</small></div>
        <span></span>
        <div class="sr"><button type="button" class="lnk" onclick={() => data.set(app.slug, key, null)}>{t('app.clear')}</button></div>
      </div>
    {/each}
  </section>
{/if}
</div>

<section class="card">
  <div class="cardh">
    <span>{t('nav.history')}</span><span class="n">{total}</span>
    {#if total > recent.length}<a class="lnk" href="/history" onclick={router.follow}>{t('app.allChanges')}</a>{/if}
  </div>
  {#if recent.length}
    <HistoryTable items={recent} where={false} label={t('nav.history')} />
  {:else}
    <ewo-empty compact heading={t('history.none')}>{t('app.noHistory', { name: app.name })}</ewo-empty>
  {/if}
</section>

<style>
  .apphd {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .apphd > div {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .apphd .sub {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pad {
    padding: 10px 16px 0;
  }
  .cardh .lnk {
    font-weight: 400;
  }
  .forget {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    padding: 12px 16px 14px;
  }
  .forget .hint {
    flex: 1 1 320px;
    min-width: 0;
    margin: 0;
  }
  .forget .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-left: auto;
  }
</style>
