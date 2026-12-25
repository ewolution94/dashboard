<!--
  A list of items with fields of their own (Aale Spiele's games: each on or off), in an order that's
  part of the setting. A bool field named `on` strikes the row through when it's off.
-->
<script lang="ts">
  import { builtIn, check, type EnumSpec, type ItemsSpec, type ItemsValue, type Json } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { clone, itemLabel, labelOf, optionLabel, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';

  let { app, key, spec }: { app: AppInfo; key: string; spec: ItemsSpec } = $props();

  const isSet = $derived(data.value(app.slug, key) !== undefined);
  const items = $derived((check(spec, data.value(app.slug, key)) ?? builtIn(key, spec)) as ItemsValue);
  const label = $derived(labelOf(key, spec));
  const fields = $derived(Object.entries(spec.fields));
  const on = $derived('on' in spec.fields ? items.filter((i) => i.on !== false).length : null);
  const hint = (id: string) => tx(spec.ids.find((i) => i.id === id)?.hint);

  function field(id: string, name: string, value: Json) {
    const next = clone(items);
    const item = next.find((i) => i.id === id);
    if (!item) return;
    item[name] = value;
    data.set(app.slug, key, next);
  }

  function reorder(order: string[]) {
    data.set(app.slug, key, order.map((id) => items.find((i) => i.id === id)!).filter(Boolean));
  }

  const options = (spec: EnumSpec) => spec.options.map((o) => ({ value: String(o), label: optionLabel(spec, o) }));
</script>

<section class="card">
  <div class="cardh">
    <span>{#if isSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{label}</span>
    <span class="n">{on === null ? items.length : t('items.on', { count: on, all: items.length })}</span>
    {#if isSet}<button type="button" class="lnk" onclick={() => data.set(app.slug, key, null)}>{t('row.backBuiltIn')}</button>{/if}
  </div>
  <ewo-reorder {label} arrows onchange={(e) => e.target === e.currentTarget && reorder(e.detail.order)}>
    {#each items as item, i (item.id)}
      {@const name = itemLabel(spec.ids, item.id)}
      <div class="lrow" class:off={item.on === false} data-key={item.id} data-label={name}>
        <span class="num">{String(i + 1).padStart(2, '0')}</span>
        <span class="ln"><span>{name}</span></span>
        <span class="lh">{hint(item.id)}</span>
        <span class="acts">
          {#each fields as [fname, fspec] (fname)}
            {#if fspec.type === 'bool'}
              <ewo-switch checked={item[fname] === true} aria-label={`${name}: ${labelOf(fname, fspec)}`} onchange={(e) => field(item.id, fname, e.detail.checked)}></ewo-switch>
            {:else if fspec.type === 'enum'}
              <ewo-segmented size="sm" label={`${name}: ${labelOf(fname, fspec)}`} value={String(item[fname])} options={options(fspec)} onchange={(e) => field(item.id, fname, (fspec as EnumSpec).options.find((o) => String(o) === e.detail.value) ?? null)}></ewo-segmented>
            {/if}
          {/each}
        </span>
      </div>
    {/each}
  </ewo-reorder>
</section>
