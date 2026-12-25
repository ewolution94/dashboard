<!--
  One small setting on an app's page, its control drawn from the manifest: a switch, a choice, a
  number or a line of text. A family setting says where its value comes from and goes back there;
  an app's own goes back to built-in. A dot marks a value set here.
-->
<script lang="ts">
  import { isFamilyRef, specOf, type EnumSpec, type Json, type NumberSpec, type SettingSpec } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { formatValue, labelOf, optionLabel, resolveOne, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import SourceBadge from './SourceBadge.svelte';

  let { app, key, spec }: { app: AppInfo; key: string; spec: SettingSpec } = $props();

  const own = $derived(specOf(key, spec)!);
  const family = $derived(isFamilyRef(spec));
  const fixed = $derived(isFamilyRef(spec) && spec.fixed !== undefined);
  const r = $derived(resolveOne(app.manifest!, key, data.values('family'), data.values(app.slug)));
  const isSet = $derived(r.source === 'app');
  const label = $derived(labelOf(key, spec));
  const help = $derived.by(() => {
    if (!family) return tx(own.help);
    if (fixed) return t('row.fixed', { name: app.name });
    if (r.source === 'app') return t('row.app');
    if (r.source === 'own') return t('row.own', { name: app.name });
    if (r.source === 'family') return t('row.family');
    return t('row.builtIn');
  });
  /** Where "back" goes: the app's own default for a family setting that has one, else the family. */
  const back = $derived(!family ? t('row.backBuiltIn') : isFamilyRef(spec) && spec.default !== undefined ? t('row.backOwn') : t('row.backFamily'));

  /** A whole number in a short range reads better as a row of choices than as a field. */
  const steps = $derived.by(() => {
    if (own.type !== 'int' && own.type !== 'number') return null;
    const { min, max, step = 1 } = own;
    if (min === undefined || max === undefined || (max - min) / step + 1 > 7) return null;
    return Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => Number((min + i * step).toFixed(6)));
  });
  let error = $state('');

  const set = (value: Json | null) => data.set(app.slug, key, value);
  const options = (spec: EnumSpec) => spec.options.map((o) => ({ value: String(o), label: optionLabel(spec, o) }));
  const pick = (spec: EnumSpec, raw: string) => spec.options.find((o) => String(o) === raw);

  function typed(spec: NumberSpec, raw: string) {
    const n = Number(raw.replace(',', '.'));
    const fits = raw.trim() !== '' && Number.isFinite(n) && (spec.type === 'number' || Number.isInteger(n)) && (spec.min === undefined || n >= spec.min) && (spec.max === undefined || n <= spec.max);
    error = fits ? '' : t('row.range', { min: spec.min ?? '–', max: spec.max ?? '–' });
    if (fits) set(n);
  }
</script>

{#snippet side()}
  <div class="sr">
    <SourceBadge source={r.source} />
    {#if isSet}<button type="button" class="lnk" onclick={() => set(null)}>{back}</button>{/if}
  </div>
{/snippet}

{#if own.type === 'bool' && !fixed}
  <div class="srow">
    <ewo-switch row checked={r.value === true} onchange={(e) => set(e.detail.checked)}>
      {#if isSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{label}
      {#if help}<span slot="hint">{help}</span>{/if}
    </ewo-switch>
    {@render side()}
  </div>
{:else}
  <div class="srow">
    <div class="sl2">
      <b>{#if isSet}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{label}</b>
      {#if help}<small>{help}</small>{/if}
    </div>
    {#if fixed}
      <span class="fixedv">{t('row.only', { value: formatValue(own, r.value) })}</span>
    {:else if own.type === 'enum'}
      <ewo-segmented {label} value={String(r.value)} options={options(own)} onchange={(e) => set(pick(own as EnumSpec, e.detail.value) ?? null)}></ewo-segmented>
    {:else if (own.type === 'int' || own.type === 'number') && steps}
      <ewo-segmented {label} value={String(r.value)} options={steps.map((n) => ({ value: String(n), label: String(n) }))} onchange={(e) => set(Number(e.detail.value))}></ewo-segmented>
    {:else if own.type === 'int' || own.type === 'number'}
      <ewo-field class="num" size="sm" nolabel {label} type="number" inputmode={own.type === 'int' ? 'numeric' : 'decimal'} value={String(r.value ?? '')} {error} onchange={(e) => typed(own as NumberSpec, e.detail.value)}></ewo-field>
    {:else if own.type === 'text'}
      <ewo-field class="txt" size="sm" nolabel {label} value={String(r.value ?? '')} maxlength={own.maxLength} multiline={own.multiline} onchange={(e) => set(e.detail.value)}></ewo-field>
    {:else}
      <span class="fixedv">{formatValue(own, r.value)}</span>
    {/if}
    {@render side()}
  </div>
{/if}

<style>
  .num {
    width: 120px;
  }
  .txt {
    width: min(320px, 100%);
  }
</style>
