<!--
  The desktop's sidebar: Overview, Family and History, then a page per layout setting (Atrium's
  wall, the landing's pins, Aale Spiele's games: whatever the manifests declare), then every app.
  Each shows how many values are set here, and a layout page its draft, while one waits for Apply.
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { drafts } from '../lib/drafts.svelte.ts';
  import { router, pathOf } from '../lib/router.svelte.ts';
  import { pagesOf, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { ui } from '../lib/prefs.svelte.ts';

  const route = $derived(router.route);
  const apps = $derived(data.state?.apps ?? []);
  const setIn = (scope: string, keys?: string[]) => {
    const values = data.values(scope);
    return (keys ?? Object.keys(values)).filter((k) => k in values).length;
  };
  const layouts = $derived(apps.flatMap((app) => pagesOf(app.manifest).map((page) => ({ app, page }))));
  // The button's page is part of Feedback, the reports' switches part of Errors.
  const current = (path: string) => (route.name === 'feedbackButton' ? '/feedback' : route.name === 'errorReports' ? '/errors' : pathOf(route)) === path;
  const newErrors = $derived((data.state?.errors?.new ?? 0) + (data.state?.errors?.regressed ?? 0));
</script>

<aside class="side">
  <div class="sideh">
    <a class="brand" href="/" onclick={router.follow}><i class="mk"></i><span>Dashboard</span></a>
    <ewo-settings-button label={t('settings.title')} onclick={() => (ui.settings = true)}></ewo-settings-button>
  </div>
  <nav class="nav" aria-label="Dashboard">
    <a href="/" onclick={router.follow} aria-current={current('/') ? 'page' : undefined}><span class="nl">{t('nav.overview')}</span></a>
    <a href="/family" onclick={router.follow} aria-current={current('/family') ? 'page' : undefined}>
      <span class="nl">{t('nav.family')}</span>{#if setIn('family')}<span class="n">{setIn('family')}</span>{/if}
    </a>
    <a href="/feedback" onclick={router.follow} aria-current={current('/feedback') ? 'page' : undefined}>
      <span class="nl">{t('nav.feedback')}</span>{#if data.state?.feedback?.new}<span class="n new">{t('nav.newCount', { count: data.state.feedback.new })}</span>{/if}
    </a>
    <a href="/errors" onclick={router.follow} aria-current={current('/errors') ? 'page' : undefined}>
      <span class="nl">{t('nav.errors')}</span>{#if newErrors}<span class="n new">{t('nav.newCount', { count: newErrors })}</span>{/if}
    </a>
    <a href="/whats-new" onclick={router.follow} aria-current={current('/whats-new') ? 'page' : undefined}><span class="nl">{t('nav.whatsNew')}</span></a>
    <a href="/history" onclick={router.follow} aria-current={current('/history') ? 'page' : undefined}>
      <span class="nl">{t('nav.history')}</span>{#if data.rev}<span class="n">{data.rev}</span>{/if}
    </a>
  </nav>
  {#if layouts.length}
    <div class="navg">
      <p class="navlab">{t('nav.layout')}</p>
      <nav class="nav" aria-label={t('nav.layout')}>
        {#each layouts as { app, page } (`${app.slug}/${page.id}`)}
          {@const path = `/apps/${app.slug}/${page.id}`}
          {@const n = setIn(app.slug, page.keys)}
          <a href={path} onclick={router.follow} aria-current={current(path) ? 'page' : undefined}>
            <span class="nl">{app.name} · {tx(page.title)}</span>
            {#if drafts.waiting(app.slug, page.keys)}<span class="n">{t('nav.draft')}</span>{:else if n}<span class="n">{n}</span>{/if}
          </a>
        {/each}
      </nav>
    </div>
  {/if}
  <div class="navg">
    <p class="navlab">{t('nav.apps')}</p>
    <nav class="nav" aria-label={t('nav.apps')}>
      {#each apps as app (app.slug)}
        {@const path = `/apps/${app.slug}`}
        {@const n = setIn(app.slug)}
        <a href={path} onclick={router.follow} aria-current={current(path) ? 'page' : undefined} class:quiet={!app.manifest}>
          <span class="nl">{app.name}</span>{#if n}<span class="n">{n}</span>{/if}
        </a>
      {/each}
    </nav>
  </div>
</aside>

<style>
  .side {
    position: sticky;
    top: 0;
    height: 100dvh;
    overflow: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding: 18px 12px 28px;
    border-right: 1px solid var(--ewo-line);
    scrollbar-width: thin;
  }
  @media (min-width: 1921px) {
    .side {
      border-left: 1px solid var(--ewo-line);
    }
  }
  .sideh {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .navg {
    display: grid;
    gap: 2px;
  }
  .navlab {
    font: 500 10.5px/1 var(--ewo-mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ewo-fg-3);
    padding: 0 8px 6px;
  }
  .nav {
    display: grid;
    gap: 2px;
  }
  .nav a {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border-radius: var(--ewo-r-xs);
    color: var(--ewo-fg-2);
    text-decoration: none;
    min-width: 0;
  }
  .nav a.quiet {
    color: var(--ewo-fg-3);
  }
  .nav .nl {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav .n {
    margin-left: auto;
    font-size: 11px;
    color: var(--ewo-fg-3);
  }
  .nav .n.new {
    color: var(--ewo-fg);
    font-weight: 600;
  }
  .nav a[aria-current] {
    background: var(--ewo-bg-raised);
    color: var(--ewo-fg);
    font-weight: 600;
    box-shadow: 0 0 0 1px var(--ewo-line);
  }
  .nav a:focus-visible,
  .brand:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: 1px;
  }
  @media (hover: hover) and (pointer: fine) {
    .nav a:not([aria-current]):hover {
      background: var(--ewo-fill);
    }
  }
</style>
