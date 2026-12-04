<!--
  /feedback/button: where the feedback button shows. A switch per app that has it (the catalogue's
  `feedback: true`), on by default and grouped like the overview; the apps without it yet are one
  greyed line at the end. Off takes the button out of that app on its next page load (the script every
  app relays carries the hosts where it's off), and Dashboard refuses reports from there.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  const state = $derived(data.state);
  const off = $derived(new Set(state?.feedbackOff ?? []));
  const listed = $derived(state?.apps.filter((a) => a.group !== 'other') ?? []);
  const supported = $derived(listed.filter((a) => a.feedback));
  const without = $derived(listed.filter((a) => !a.feedback));
  const groups = $derived(
    (state?.groups ?? [])
      .map((g) => ({ id: g.id, label: tx(g.label, g.id), apps: supported.filter((a) => a.group === g.id) }))
      .filter((g) => g.apps.length),
  );
  const showing = $derived(supported.filter((a) => !off.has(a.slug)).length);
</script>

<div class="hd">
  <a class="back lnk" href="/feedback" onclick={router.follow}>← {t('feedback.buttonBack')}</a>
  <h1 class="h1">{t('feedback.button')}</h1>
  <p class="sub">{t('feedback.buttonHint')}</p>
</div>

<section class="card">
  <div class="cardh"><span>{t('feedback.buttonApps')}</span><span class="n">{t('feedback.buttonCount', { shown: showing, all: supported.length })}</span></div>
  {#each groups as group (group.id)}
    <div class="grp">
      <h2 class="gh">{group.label}</h2>
      <ul class="grid">
        {#each group.apps as app (app.slug)}
          <li class="app">
            <AppIcon slug={app.slug} name={app.name} size="sm" />
            <ewo-switch row checked={!off.has(app.slug)} onchange={(e) => data.setFeedbackButton(app.slug, e.detail.checked)}>{app.name}</ewo-switch>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
  {#if without.length}
    <p class="without">
      <span class="wl">{t('feedback.buttonWithout')}</span>
      {without.map((a) => a.name).join(' · ')}
    </p>
  {/if}
</section>

<style>
  .back {
    justify-self: start;
    font-size: var(--ewo-text-sm);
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
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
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
