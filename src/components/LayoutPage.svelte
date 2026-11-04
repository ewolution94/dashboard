<!--
  One of an app's layout pages (a group of its manifest holding lists, picks or a wall): Atrium's
  wall, the landing's pins, Aale Spiele's games. Each setting gets the editor its type asks for; the
  lists a pick draws from are drawn inside the pick's editor.
-->
<script lang="ts">
  import { specOf, type ItemsSpec, type LayoutSpec, type OrderSpec, type PickSpec } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { tx, type Page } from '../lib/describe.ts';
  import ItemsEditor from './ItemsEditor.svelte';
  import OrderEditor from './OrderEditor.svelte';
  import PinsEditor from './PinsEditor.svelte';
  import WallEditor from './WallEditor.svelte';

  let { app, page }: { app: AppInfo; page: Page } = $props();

  const specs = $derived(page.keys.map((key) => ({ key, spec: specOf(key, app.manifest!.settings[key])! })));
  /** The lists a pick on this page draws from: drawn by the pick, not on their own. */
  const drawn = $derived(new Set(specs.flatMap(({ spec }) => (spec.type === 'pick' ? (spec.from ?? []) : []))));
  const help = $derived(tx(specs.find(({ spec }) => spec.help)?.spec.help));
  const orders = (pick: PickSpec) =>
    (pick.from ?? []).flatMap((key) => {
      const spec = specOf(key, app.manifest!.settings[key]);
      return spec?.type === 'order' ? [{ key, spec }] : [];
    });
</script>

<div class="hd">
  <h1 class="h1">{app.name} · {tx(page.title)}</h1>
  {#if help}<p class="sub">{help}</p>{/if}
</div>

<!-- A wall takes the page's width; the lists flow, two columns on a wide page. -->
{#each specs as { key, spec } (key)}
  {#if spec.type === 'layout'}
    <WallEditor {app} {key} spec={spec as LayoutSpec} />
  {/if}
{/each}
{#if specs.some(({ spec }) => spec.type !== 'layout')}
  <div class="flow">
    {#each specs as { key, spec } (key)}
      {#if spec.type === 'pick'}
        <PinsEditor {app} {key} spec={spec as PickSpec} orders={orders(spec as PickSpec)} />
      {:else if spec.type === 'items'}
        <ItemsEditor {app} {key} spec={spec as ItemsSpec} />
      {:else if spec.type === 'order' && !drawn.has(key)}
        <OrderEditor {app} {key} spec={spec as OrderSpec} />
      {/if}
    {/each}
  </div>
{/if}
