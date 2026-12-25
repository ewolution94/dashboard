<!-- A list whose order is the setting, on Folio's ewo-reorder: drag a row by its grip, or the arrows. -->
<script lang="ts">
  import { builtIn, check, type OrderSpec } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { itemLabel, labelOf, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';

  let { app, key, spec }: { app: AppInfo; key: string; spec: OrderSpec } = $props();

  const isSet = $derived(data.value(app.slug, key) !== undefined);
  const order = $derived((check(spec, data.value(app.slug, key)) ?? builtIn(key, spec)) as string[]);
  const label = $derived(labelOf(key, spec));
  const hint = (id: string) => tx(spec.ids.find((i) => i.id === id)?.hint);
</script>

<section class="card">
  <div class="cardh">
    <span>{#if isSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{label}</span><span class="n">{order.length}</span>
    {#if isSet}<button type="button" class="lnk" onclick={() => data.set(app.slug, key, null)}>{t('row.backBuiltIn')}</button>{/if}
  </div>
  <ewo-reorder {label} arrows onchange={(e) => e.target === e.currentTarget && data.set(app.slug, key, e.detail.order)}>
    {#each order as id, i (id)}
      <div class="lrow" data-key={id} data-label={itemLabel(spec.ids, id)}>
        <span class="num">{String(i + 1).padStart(2, '0')}</span>
        <span class="ln"><span>{itemLabel(spec.ids, id)}</span></span>
        <span class="lh">{hint(id)}</span>
        <span class="acts"></span>
      </div>
    {/each}
  </ewo-reorder>
</section>
