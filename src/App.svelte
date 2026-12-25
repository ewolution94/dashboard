<!--
  Dashboard's shell: the sidebar on a desktop, the top bar with tabs on a phone, and the page the
  address names. Everything comes from one /api/state answer (lib/data.svelte.ts).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { data } from './lib/data.svelte.ts';
  import { router } from './lib/router.svelte.ts';
  import { appBy, pagesOf } from './lib/describe.ts';
  import { locale, t } from './lib/i18n/index.svelte.ts';
  import Sidebar from './components/Sidebar.svelte';
  import TopBar from './components/TopBar.svelte';
  import Settings from './components/Settings.svelte';
  import Leave from './components/Leave.svelte';
  import Overview from './components/Overview.svelte';
  import Family from './components/Family.svelte';
  import AppPage from './components/AppPage.svelte';
  import LayoutPage from './components/LayoutPage.svelte';
  import History from './components/History.svelte';
  import Feedback from './components/Feedback.svelte';
  import FeedbackButtons from './components/FeedbackButtons.svelte';
  import Errors from './components/Errors.svelte';
  import ErrorReports from './components/ErrorReports.svelte';
  import WhatsNew from './components/WhatsNew.svelte';

  // The first screen is in (or the error): the splash can lift (public/boot.js).
  onMount(() => void data.load().then(() => requestAnimationFrame(() => dispatchEvent(new Event('splash:ready')))));

  const route = $derived(router.route);
  const app = $derived(route.name === 'app' || route.name === 'page' ? appBy(data.state, route.slug) : undefined);
  const page = $derived(route.name === 'page' && app ? pagesOf(app.manifest).find((p) => p.id === route.page) : undefined);

  $effect(() => {
    const name = route.name === 'family' ? t('nav.family') : route.name === 'history' ? t('nav.history') : route.name === 'feedback' ? t('nav.feedback') : route.name === 'feedbackButton' ? t('feedback.button') : route.name === 'errors' ? t('nav.errors') : route.name === 'errorReports' ? t('errors.reports') : route.name === 'whatsNew' ? t('nav.whatsNew') : app?.name;
    document.title = name ? `${name} · Dashboard` : 'Dashboard';
  });
</script>

<div class="shell">
  <Sidebar />
  <TopBar />
  <main class="main">
    <div class="pg">
      {#if data.state && data.away}
        <div class="away" role="status">
          <span>{t('load.away', { when: new Date(data.asOf).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) })}</span>
          <ewo-button size="sm" onclick={() => data.load()}>{t('load.retry')}</ewo-button>
        </div>
      {/if}
      {#if !data.state}
        {#if data.failed}
          <ewo-empty heading={t('load.failed')} tone="bad">
            {t('load.failedHint')}
            <ewo-button slot="actions" onclick={() => data.load()}>{t('load.retry')}</ewo-button>
          </ewo-empty>
        {:else}
          <p class="sub" aria-live="polite">{t('load.loading')}</p>
        {/if}
      {:else if route.name === 'overview'}
        <Overview />
      {:else if route.name === 'family'}
        <Family />
      {:else if route.name === 'history'}
        <History />
      {:else if route.name === 'feedback'}
        <Feedback />
      {:else if route.name === 'feedbackButton'}
        <FeedbackButtons />
      {:else if route.name === 'errors'}
        <Errors />
      {:else if route.name === 'errorReports'}
        <ErrorReports />
      {:else if route.name === 'whatsNew'}
        <WhatsNew />
      {:else if route.name === 'app' && app}
        <!-- Anew per app: what's typed or asked on one app's page isn't about the next. -->
        {#key app.slug}<AppPage {app} />{/key}
      {:else if route.name === 'page' && app && page}
        {#key `${app.slug}/${page.id}`}<LayoutPage {app} {page} />{/key}
      {:else}
        <ewo-empty heading={t('missing.heading')}>
          {t('missing.body')}
          <ewo-button slot="actions" href="/" onclick={router.to('/')}>{t('nav.overview')}</ewo-button>
        </ewo-empty>
      {/if}
    </div>
  </main>
</div>
<Settings />
<Leave />

<style>
  .main {
    min-width: 0;
  }
  .away {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin-bottom: 16px;
    padding: 10px 14px;
    border: 1px solid color-mix(in srgb, var(--ewo-bad) 45%, var(--ewo-line));
    border-radius: 10px;
    background: color-mix(in srgb, var(--ewo-bad) 7%, transparent);
  }
  .away span {
    flex: 1 1 22ch;
  }
  @media (min-width: 1921px) {
    .main {
      border-right: 1px solid var(--ewo-line);
    }
  }
</style>
