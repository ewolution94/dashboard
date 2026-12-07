<!--
  /errors/reports: which apps send their script errors to the inbox. A switch per app that loads the
  feedback script (the catalogue's `feedback: true`), grouped like the overview; off unless the
  catalogue says `errors: true` or the owner switched it on here. The apps without the script are one
  greyed line at the end. Off takes the capture out of that app's pages on their next load (the script
  every app relays carries the hosts where it's on), and Dashboard refuses what still arrives.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { tx } from '../lib/describe.ts';
  import { t, type MessageKey } from '../lib/i18n/index.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  const HINTS = new Set(['pitcher', 'linea', 'continuum', 'fundus']);

  const state = $derived(data.state);
  const on = $derived(new Set(state?.errorsOn ?? []));
  const listed = $derived(state?.apps.filter((a) => a.group !== 'other') ?? []);
  const supported = $derived(listed.filter((a) => a.feedback));
  const without = $derived(listed.filter((a) => !a.feedback));
  const groups = $derived(
    (state?.groups ?? [])
      .map((g) => ({ id: g.id, label: tx(g.label, g.id), apps: supported.filter((a) => a.group === g.id) }))
      .filter((g) => g.apps.length),
  );
  const count = $derived(supported.filter((a) => on.has(a.slug)).length);
  const hint = (slug: string, byDefault?: boolean) =>
    HINTS.has(slug) ? t(`errors.hint.${slug}` as MessageKey) : byDefault ? t('errors.hint.byDefault') : '';
</script>

<div class="hd">
  <a class="back lnk" href="/errors" onclick={router.follow}>← {t('errors.reportsBack')}</a>
  <h1 class="h1">{t('errors.reports')}</h1>
  <p class="sub">{t('errors.reportsSub')}</p>
</div>

<section class="card">
  <div class="cardh"><span>{t('errors.reportsApps')}</span><span class="n">{t('errors.reportsCount', { on: count, all: supported.length })}</span></div>
  {#each groups as group (group.id)}
    <div class="grp">
      <h2 class="gh">{group.label}</h2>
      <ul class="grid">
        {#each group.apps as app (app.slug)}
          {@const note = hint(app.slug, app.errors)}
          <li class="app">
            <AppIcon slug={app.slug} name={app.name} size="sm" />
            <ewo-switch row checked={on.has(app.slug)} onchange={(e) => data.setErrorReports(app.slug, e.detail.checked)}>
              {app.name}
              {#if note}<span slot="hint">{note}</span>{/if}
            </ewo-switch>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
  {#if without.length}
    <p class="without">
      <span class="wl">{t('errors.reportsWithout')}</span>
      {without.map((a) => a.name).join(' · ')}
    </p>
  {/if}
</section>
<p class="hint">{t('errors.reportsOff')}</p>

<style>
  .back {
    justify-self: start;
    font-size: var(--ewo-text-sm);
  }
  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--ewo-fg-2);
  }
  .grp {
    padding: 14px 16px 4px;
  }
  .gh {
    margin: 0 0 6px;
    font-size: var(--ewo-text-xs);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ewo-fg-3);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: 0 32px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .app {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 7px 0;
    border-top: 1px solid var(--ewo-line);
  }
  .app > ewo-switch {
    flex: 1;
    min-width: 0;
  }
  .without {
    display: grid;
    gap: 2px;
    margin: 10px 0 0;
    padding: 12px 16px 14px;
    border-top: 1px solid var(--ewo-line);
    font-size: var(--ewo-text-sm);
    color: var(--ewo-fg-3);
  }
  .wl {
    font-size: var(--ewo-text-xs);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
</style>
