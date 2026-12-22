<!--
  /feedback/button: which buttons show at the end of each app's settings. Two switches per app that
  loads the feedback script (the catalogue's `feedback: true`), grouped like the overview: Feedback, on
  by default, and Coffee, off by default (server/coffee.mjs), with the one page every coffee row leads
  to. The apps without the script yet are one greyed line at the end. A switch changes that app on its
  next page load: the script every app relays carries the hosts. Dashboard refuses reports from an app
  whose Feedback is off, and Coffee needs its page's address first.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  const current = $derived(data.state);
  const off = $derived(new Set(current?.feedbackOff ?? []));
  const coffee = $derived(new Set(current?.coffee?.on ?? []));
  const page = $derived(current?.coffee?.url ?? '');
  const listed = $derived(current?.apps.filter((a) => a.group !== 'other') ?? []);
  const supported = $derived(listed.filter((a) => a.feedback));
  const without = $derived(listed.filter((a) => !a.feedback));
  const groups = $derived(
    (current?.groups ?? [])
      .map((g) => ({ id: g.id, label: tx(g.label, g.id), apps: supported.filter((a) => a.group === g.id) }))
      .filter((g) => g.apps.length),
  );
  const showing = $derived(supported.filter((a) => !off.has(a.slug)).length);
  const pouring = $derived(page ? supported.filter((a) => coffee.has(a.slug)).length : 0);

  let bad = $state(false);
  const savePage = async (value: string) => (bad = !(await data.setCoffeePage(value)));
</script>

<div class="hd">
  <a class="back lnk" href="/feedback" onclick={router.follow}>← {t('feedback.buttonBack')}</a>
  <h1 class="h1">{t('feedback.button')}</h1>
  <p class="sub">{t('feedback.buttonHint')}</p>
</div>

<section class="card">
  <div class="cardh"><span>{t('feedback.buttonApps')}</span><span class="n">{t('feedback.buttonCount', { shown: showing, all: supported.length })} · {t('coffee.count', { on: pouring, all: supported.length })}</span></div>
  <div class="page">
    <span class="pl">{t('coffee.page')}<small>{t('coffee.pageHint')}</small></span>
    <ewo-field class="pf" type="url" nolabel label={t('coffee.page')} placeholder="https://" value={page} error={bad ? t('coffee.pageBad') : ''} maxlength={200} autocomplete="off" oninput={() => (bad = false)} onchange={(e) => savePage(e.detail.value)}></ewo-field>
  </div>
  {#each groups as group (group.id)}
    <div class="grp">
      <h2 class="gh">{group.label}</h2>
      <ul class="grid">
        {#each group.apps as app, i (app.slug)}
          <li class="app" class:second={i === 1}>
            <span class="cols" aria-hidden="true"><span>{t('feedback.buttonColumn')}</span><span>{t('coffee.column')}</span></span>
            <AppIcon slug={app.slug} name={app.name} size="sm" />
            <span class="nm">{app.name}</span>
            <ewo-switch aria-label={`${app.name}: ${t('feedback.buttonColumn')}`} checked={!off.has(app.slug)} onchange={(e) => data.setFeedbackButton(app.slug, e.detail.checked)}></ewo-switch>
            <ewo-switch aria-label={`${app.name}: ${t('coffee.column')}`} checked={Boolean(page) && coffee.has(app.slug)} disabled={!page} onchange={(e) => data.setCoffee(app.slug, e.detail.checked)}></ewo-switch>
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
  .page {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 24px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--ewo-line);
  }
  .pl {
    flex: 1 1 260px;
  }
  .pl small {
    display: block;
    margin-top: 2px;
    font-size: var(--ewo-text-xs);
    line-height: 1.4;
    color: var(--ewo-fg-3);
  }
  .pf {
    flex: 1 1 260px;
    max-width: 360px;
  }
  .grp {
    padding: 14px 16px 4px;
    container-type: inline-size;
  }
  .gh,
  .cols {
    font-size: var(--ewo-text-xs);
    font-weight: 600;
    color: var(--ewo-fg-3);
  }
  .gh {
    margin: 0;
    line-height: 20px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0 32px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  .app {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 68px 68px;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 7px 0;
    border-top: 1px solid var(--ewo-line);
  }
  .app > ewo-switch {
    justify-self: center;
  }
  /* The two columns' names, above the first app of each column of apps. */
  .cols {
    position: absolute;
    right: 0;
    bottom: calc(100% + 7px);
    display: none;
    grid-template-columns: 68px 68px;
    gap: 10px;
    line-height: 20px;
    text-align: center;
  }
  .app:first-child .cols {
    display: grid;
  }
  @container (min-width: 660px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .second .cols {
      display: grid;
    }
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
