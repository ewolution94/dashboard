<!--
  The phone's top bar: Back on an app's pages, the brand, Settings, and tabs for Overview, Family,
  each layout page and History. Sticky, never hiding (learnings/ui-preferences.md).
-->
<script lang="ts">
  import { data } from '../lib/data.svelte.ts';
  import { router, pathOf } from '../lib/router.svelte.ts';
  import { pagesOf, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { ui } from '../lib/prefs.svelte.ts';

  const route = $derived(router.route);
  const layouts = $derived((data.state?.apps ?? []).flatMap((app) => pagesOf(app.manifest).map((page) => ({ path: `/apps/${app.slug}/${page.id}`, label: tx(page.title) }))));
  const newErrors = $derived((data.state?.errors?.new ?? 0) + (data.state?.errors?.regressed ?? 0));
  const tabs = $derived([
    { path: '/', label: t('nav.overview') },
    { path: '/family', label: t('nav.family') },
    { path: '/feedback', label: data.state?.feedback?.new ? `${t('nav.feedback')} · ${data.state.feedback.new}` : t('nav.feedback') },
    { path: '/errors', label: newErrors ? `${t('nav.errors')} · ${newErrors}` : t('nav.errors') },
    { path: '/whats-new', label: t('nav.whatsNew') },
    ...layouts,
    { path: '/history', label: t('nav.history') },
  ]);
  // The button's page is part of Feedback, the reports' switches part of Errors.
  const here = $derived(route.name === 'feedbackButton' ? '/feedback' : route.name === 'errorReports' ? '/errors' : pathOf(route));
  const inApp = $derived(route.name === 'app' || route.name === 'page');
  let strip: HTMLElement | undefined = $state();

  // The current tab scrolls into view when the page changes, and once the tabs have their words.
  const words = $derived(tabs.map((tab) => tab.label).join());
  $effect(() => {
    void here;
    void words;
    strip?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
</script>

<header class="top">
  <div class="topr">
    {#if inApp}
      <ewo-button icon size="sm" variant="quiet" label={t('nav.back')} onclick={() => router.back(route.name === 'page' ? `/apps/${route.slug}` : '/')}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </ewo-button>
    {/if}
    <a class="brand" href="/" onclick={router.follow}><i class="mk"></i><span>Dashboard</span></a>
    <ewo-settings-button label={t('settings.title')} onclick={() => (ui.settings = true)}></ewo-settings-button>
  </div>
  <nav class="tabs" aria-label="Dashboard" bind:this={strip}>
    {#each tabs as tab (tab.path)}
      <a href={tab.path} onclick={router.follow} aria-current={here === tab.path ? 'page' : undefined}>{tab.label}</a>
    {/each}
  </nav>
</header>

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 10;
    display: grid;
    gap: 8px;
    padding: calc(6px + env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) 0 max(16px, env(safe-area-inset-left, 0px));
    background: color-mix(in srgb, var(--ewo-bg) 92%, transparent);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--ewo-line);
  }
  .topr {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
  }
  .topr ewo-settings-button {
    margin-left: auto;
  }
  .brand {
    padding-left: 2px;
  }
  .tabs {
    display: flex;
    gap: 4px;
    overflow-x: auto;
    scroll-padding-inline: 16px;
    scrollbar-width: none;
    margin: 0 calc(-1 * max(16px, env(safe-area-inset-right, 0px))) 0 calc(-1 * max(16px, env(safe-area-inset-left, 0px)));
    padding: 0 max(16px, env(safe-area-inset-right, 0px)) 10px max(16px, env(safe-area-inset-left, 0px));
  }
  .tabs::-webkit-scrollbar {
    display: none;
  }
  .tabs a {
    flex: none;
    padding: 5px 11px;
    border-radius: var(--ewo-r-pill);
    color: var(--ewo-fg-2);
    font-size: 13px;
    text-decoration: none;
  }
  .tabs a[aria-current] {
    background: var(--ewo-invert);
    color: var(--ewo-invert-ink);
  }
  .tabs a:focus-visible,
  .brand:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: 1px;
  }
</style>
