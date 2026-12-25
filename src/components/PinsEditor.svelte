<!--
  A pick of n from lists (the landing's three pinned rows from its groups): pinned rows on top, the
  rest in their lists below, each list in its own order. A pick saves only when it's whole: below n
  it's a draft on this page, and the app keeps the saved one.
-->
<script lang="ts">
  import { builtIn, check, type OrderSpec, type PickSpec } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { itemLabel, labelOf, same, tx } from '../lib/describe.ts';
  import { t, tn } from '../lib/i18n/index.svelte.ts';
  import { doubled } from '../lib/press.ts';

  let { app, key, spec, orders }: { app: AppInfo; key: string; spec: PickSpec; orders: { key: string; spec: OrderSpec }[] } = $props();

  let draft = $state<string[] | null>(null);
  const isSet = $derived(data.value(app.slug, key) !== undefined);
  const saved = $derived((check(spec, data.value(app.slug, key)) ?? builtIn(key, spec)) as string[]);
  const picked = $derived(draft ?? saved);
  const label = $derived(labelOf(key, spec));
  const name = (id: string) => itemLabel(spec.ids, id);
  const hint = (id: string) => tx(spec.ids.find((i) => i.id === id)?.hint);
  const orderOf = (o: { key: string; spec: OrderSpec }) => (check(o.spec, data.value(app.slug, o.key)) ?? builtIn(o.key, o.spec)) as string[];
  const lists = $derived.by(() => {
    let start = picked.length;
    return orders.map((o) => {
      const full = orderOf(o);
      const shown = full.filter((id) => !picked.includes(id));
      const list = { ...o, full, shown, start };
      start += shown.length;
      return list;
    });
  });

  function pin(id: string) {
    const next = [...picked, id];
    if (next.length < spec.n) {
      draft = next;
      return;
    }
    draft = null;
    if (!same(next, saved)) data.set(app.slug, key, next);
  }

  const unpin = (id: string) => (draft = picked.filter((x) => x !== id));

  /** A list's new order among the rows it shows; the pinned ones keep their places in it. */
  function reorder(list: { key: string; full: string[]; shown: string[] }, shown: string[]) {
    const next = [...list.full];
    list.full.forEach((id, i) => {
      if (list.shown.includes(id)) next[i] = shown.shift()!;
    });
    data.set(app.slug, list.key, next);
  }

  function reset() {
    draft = null;
    data.set(app.slug, key, null);
  }
</script>

<div class="pick">
  <section class="card">
    <div class="cardh">
      <span>{#if isSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{label}</span>
      <span class="n">{t('pins.of', { count: picked.length, n: spec.n })}</span>
      {#if isSet || draft}<button type="button" class="lnk" onclick={reset}>{t('row.backBuiltIn')}</button>{/if}
    </div>
    <div class="lrows">
      {#each Array.from({ length: spec.n }, (_, i) => picked[i]) as id, i (id ?? `empty-${i}`)}
        {#if id}
          <div class="lrow">
            <span class="num">{String(i + 1).padStart(2, '0')}</span>
            <span class="ln"><span>{name(id)}</span></span>
            <span class="lh">{hint(id)}</span>
            <span class="acts"><ewo-button size="sm" label={t('pins.unpinOne', { name: name(id) })} onclick={(e) => doubled(e) || unpin(id)}>{t('pins.unpin')}</ewo-button></span>
          </div>
        {:else}
          <div class="lrow empty">
            <span class="num">··</span>
            <span class="ln">{t('pins.empty')}</span>
            <span class="lh"></span>
            <span class="acts"></span>
          </div>
        {/if}
      {/each}
    </div>
  </section>

  {#if picked.length < spec.n}
    <p class="warn" role="status">{tn('pins.more', spec.n - picked.length)} {t('pins.until', { list: saved.map(name).join(', ') })}</p>
  {/if}
</div>

{#each lists as list (list.key)}
  {@const isOrderSet = data.value(app.slug, list.key) !== undefined}
  <section class="card">
    <div class="cardh">
      <span>{#if isOrderSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{labelOf(list.key, list.spec)}</span><span class="n">{list.shown.length}</span>
      {#if isOrderSet}<button type="button" class="lnk" onclick={() => data.set(app.slug, list.key, null)}>{t('row.backBuiltIn')}</button>{/if}
    </div>
    <ewo-reorder label={labelOf(list.key, list.spec)} arrows onchange={(e) => e.target === e.currentTarget && reorder(list, [...e.detail.order])}>
      {#each list.shown as id, i (id)}
        <div class="lrow" data-key={id} data-label={name(id)}>
          <span class="num">{String(list.start + i + 1).padStart(2, '0')}</span>
          <span class="ln"><span>{name(id)}</span></span>
          <span class="lh">{hint(id)}</span>
          <span class="acts"><ewo-button size="sm" label={t('pins.pinOne', { name: name(id) })} disabled={picked.length >= spec.n} onclick={(e) => doubled(e) || pin(id)}>{t('pins.pin')}</ewo-button></span>
        </div>
      {/each}
    </ewo-reorder>
  </section>
{/each}
