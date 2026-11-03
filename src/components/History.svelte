<!-- Every change, newest first, a page at a time; it reloads when a change lands anywhere. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { getHistory, type Revision } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import HistoryTable from './HistoryTable.svelte';

  const PAGE = 50;
  let items = $state.raw<Revision[]>([]);
  let total = $state(0);
  let loaded = $state(false);
  let failed = $state(false);
  let more = $state(false);
  let ask = 0;

  $effect(() => {
    void data.rev;
    untrack(() => void load(Math.max(PAGE, items.length)));
  });

  async function load(limit: number) {
    const mine = ++ask;
    try {
      const res = await getHistory({ limit });
      if (mine !== ask) return;
      items = res.items;
      total = res.total;
      failed = false;
    } catch {
      if (mine === ask) failed = true;
    } finally {
      if (mine === ask) loaded = true;
    }
  }

  async function older() {
    const last = items.at(-1);
    if (!last || more) return;
    more = true;
    const mine = ask;
    try {
      const res = await getHistory({ before: last.id, limit: PAGE });
      if (mine !== ask) return;
      items = [...items, ...res.items];
      total = res.total;
    } catch {
      failed = true;
    } finally {
      more = false;
    }
  }
</script>

<div class="hd">
  <h1 class="h1">{t('nav.history')}</h1>
  <p class="sub">{t('history.sub')}</p>
</div>
<section class="card">
  <div class="cardh"><span>{t('history.changes')}</span><span class="n">{total}</span></div>
  {#if failed && !items.length}
    <ewo-empty compact tone="bad" heading={t('history.failed')}>
      {t('load.failedHint')}
      <ewo-button slot="actions" size="sm" onclick={() => load(PAGE)}>{t('load.retry')}</ewo-button>
    </ewo-empty>
  {:else if loaded && !items.length}
    <ewo-empty compact heading={t('history.none')}>{t('history.noneBody')}</ewo-empty>
  {:else if items.length}
    <HistoryTable {items} label={t('history.changes')} />
    {#if items.length < total}
      <div class="more">
        <ewo-button size="sm" variant="quiet" disabled={more} onclick={older}>{t('history.older', { count: total - items.length })}</ewo-button>
      </div>
    {/if}
  {/if}
</section>

<style>
  .more {
    display: flex;
    justify-content: center;
    padding: 8px;
    border-top: 1px solid var(--ewo-line);
  }
</style>
