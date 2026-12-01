<!--
  Where the feedback button shows: a switch per app, on by default. An app without the button yet (no
  `feedback: true` in the catalogue) is greyed out. Off takes the button out of that app on its next
  page load (the script every app relays carries the hosts where it's off), and Dashboard refuses
  reports from there.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  const state = $derived(data.state);
  const off = $derived(new Set(state?.feedbackOff ?? []));
  const apps = $derived(state?.apps.filter((a) => a.group !== 'other') ?? []);
  const groups = $derived(
    (state?.groups ?? [])
      .map((g) => ({ id: g.id, label: tx(g.label, g.id), apps: apps.filter((a) => a.group === g.id) }))
      .filter((g) => g.apps.length),
  );
  const supported = $derived(apps.filter((a) => a.feedback));
  const showing = $derived(supported.filter((a) => !off.has(a.slug)).length);
</script>

<section class="card">
  <div class="cardh"><span>{t('feedback.button')}</span><span class="n">{t('feedback.buttonCount', { shown: showing, all: supported.length })}</span></div>
  <p class="hint pad">{t('feedback.buttonHint')}</p>
  {#each groups as group (group.id)}
    <div class="grp">
      <h3 class="gh">{group.label}</h3>
      <ul class="grid">
        {#each group.apps as app (app.slug)}
          <li class="app" class:na={!app.feedback}>
            <AppIcon slug={app.slug} name={app.name} size="sm" />
            <ewo-switch
              row
              checked={app.feedback === true && !off.has(app.slug)}
              disabled={app.feedback ? undefined : true}
              onchange={(e) => data.setFeedbackButton(app.slug, e.detail.checked)}
            >
              {app.name}
              {#if !app.feedback}<span slot="hint">{t('feedback.buttonNotYet')}</span>{/if}
            </ewo-switch>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
</section>

<style>
  .pad {
    padding: 10px 16px 0;
  }
  .grp {
    padding: 12px 16px 4px;
  }
  .grp:last-child {
    padding-bottom: 14px;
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
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
    gap: 2px 24px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .app {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 6px 0;
    border-top: 1px solid var(--ewo-line);
  }
  .app > ewo-switch {
    flex: 1;
    min-width: 0;
  }
  .na > :global(.ic) {
    opacity: 0.45;
    filter: grayscale(1);
  }
</style>
