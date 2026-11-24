<!--
  A wall of tiles (Atrium's): per width a grid where a tile is dragged to move it and by its edge to
  resize it, and one column for a phone, where the tiles have an order and a height. The grids are
  Folio's <ewo-tile-grid>: a tile dropped on others makes room (they trade places, or move down),
  and the gaps close after every change. Changes collect in a draft until Apply saves them as one
  (lib/drafts); undo and redo step through the draft, Close gaps packs the tiles beside each other
  too. An app with a preview (Atrium) shows the draft before it's applied: the bar's Preview opens
  it there, and it follows each change. Arranging the grids takes a pointer and room, so on a phone they're shown, not edited, and the
  Phone tab opens first.
-->
<script lang="ts">
  import { builtIn, check, type Json, type LayoutSpec, type Rect } from '../../vendor/ewo/elements/config-core.js';
  import { firstFree, hasGaps, pack, type Tiles } from '../../vendor/ewo/elements/tile-grid-math.js';
  import type { AppInfo } from '../lib/api.ts';
  import { drafts } from '../lib/drafts.svelte.ts';
  import { clone, itemLabel, labelOf, tx } from '../lib/describe.ts';
  import { t, tn } from '../lib/i18n/index.svelte.ts';
  import AppIcon from './AppIcon.svelte';

  type Cells = Record<string, Rect>;
  /** Per grid its columns and each group's cells (config-core's LayoutValue, checked). */
  interface Wall {
    [grid: string]: any;
    narrow: { base: number; heights: Record<string, number>; order: Record<string, string[]> };
  }

  let { app, key, spec }: { app: AppInfo; key: string; spec: LayoutSpec } = $props();

  const narrowScreen = matchMedia('(max-width: 759px)');
  let phone = $state(narrowScreen.matches);
  $effect(() => {
    const sync = () => (phone = narrowScreen.matches);
    narrowScreen.addEventListener('change', sync);
    return () => narrowScreen.removeEventListener('change', sync);
  });

  // svelte-ignore state_referenced_locally
  let tab = $state(narrowScreen.matches ? 'narrow' : Object.keys(spec.grids)[0]);
  let selected = $state<string | null>(null);

  /** The wall on screen: the draft, or the saved one (null: the built-in one). */
  const current = $derived(drafts.value(app.slug, key));
  const draft = $derived(drafts.of(app.slug, key));
  const changed = $derived(drafts.changed(app.slug, key));
  const isSet = $derived(current !== null);
  const wall = $derived((check(spec, current) ?? builtIn(key, spec)) as Wall);
  const label = $derived(labelOf(key, spec));
  const columns = $derived(tab === 'narrow' ? 1 : spec.grids[tab].columns);
  const name = (slug: string) => itemLabel(spec.tiles, slug);
  const minOf = (slug: string): [number, number] => spec.tiles.find((tile) => tile.id === slug)?.min ?? [1, 1];
  const cellsOf = (grid: string, group: string): Cells => wall[grid]?.[group] ?? {};
  const unplacedOf = (group: string) => spec.tiles.filter((tile) => tile.group === group && !(tile.id in cellsOf(tab, group)));
  const gaps = $derived(tab !== 'narrow' && spec.groups.some((group) => hasGaps(cellsOf(tab, group.id), columns)));
  const tabs = $derived([
    ...Object.entries(spec.grids).map(([id, grid]) => ({ value: id, label: `${tx(grid.label, id)} · ${grid.columns}` })),
    { value: 'narrow', label: `${t('wall.phone')} · 1` },
  ]);
  const info = $derived.by(() => {
    if (phone) return t('wall.viewOnly');
    const group = selected && spec.tiles.find((tile) => tile.id === selected)?.group;
    const r = group && cellsOf(tab, group)[selected!];
    if (!r) return t('wall.how');
    const [mw, mh] = minOf(selected!);
    return t('wall.selected', { name: name(selected!), w: r[2], h: r[3], c: r[0], r: r[1], mw, mh });
  });

  /** Every change goes into the draft, so it can be undone, and reaches the app only with Apply. */
  const save = (next: Json | null) => drafts.change(app.slug, key, next);
  const undo = () => drafts.undo(app.slug, key);
  const redo = () => drafts.redo(app.slug, key);
  const apply = () => drafts.apply(app.slug, key);
  const discard = () => drafts.discard(app.slug, key);
  /** The app's page with this draft (only the owner, signed in there, sees it). */
  const previewUrl = $derived(app.preview && draft ? app.preview.replace('{id}', draft.id) : '');

  const mod = (event: KeyboardEvent) => (event.metaKey || event.ctrlKey) && !event.altKey;

  function keys(event: KeyboardEvent) {
    if (!mod(event)) return;
    const k = event.key.toLowerCase();
    if (k === 'z' && !event.shiftKey) undo();
    else if ((k === 'z' && event.shiftKey) || k === 'y') redo();
    else return;
    event.preventDefault();
  }

  /** ⌘S applies, wherever the focus is, while there's something to apply. */
  function saveKey(event: KeyboardEvent) {
    if (!changed || !mod(event) || event.shiftKey || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    apply();
  }

  function place(group: string, tiles: Tiles) {
    const next = clone(wall);
    next[tab][group] = tiles;
    save(next);
  }

  /** Each tile without a spot at this width into the first free one, at its smallest size. */
  function placeRest(group: string) {
    const tiles: Tiles = { ...cellsOf(tab, group) };
    for (const tile of unplacedOf(group)) {
      const [w, h] = minOf(tile.id);
      tiles[tile.id] = firstFree(tiles, Math.max(w, Math.min(columns, 6)), Math.max(h, 2), columns);
    }
    place(group, tiles);
  }

  function tidy() {
    const next = clone(wall);
    for (const group of spec.groups) next[tab][group.id] = pack(cellsOf(tab, group.id), columns);
    save(next);
  }

  function height(slug: string, h: number) {
    const next = clone(wall);
    if (h === next.narrow.base) delete next.narrow.heights[slug];
    else next.narrow.heights[slug] = h;
    save(next);
  }

  function order(group: string, ids: string[]) {
    const next = clone(wall);
    next.narrow.order[group] = ids;
    save(next);
  }
</script>

<svelte:window onkeydown={saveKey} />

<!-- svelte-ignore a11y_no_static_element_interactions: ⌘Z and ⇧⌘Z from the tiles and buttons inside -->
<div class="editor" onkeydown={keys}>
  <div class="chips">
    <ewo-segmented label={t('wall.width')} value={tab} options={tabs} onchange={(e) => ((tab = e.detail.value), (selected = null))}></ewo-segmented>
    {#if tab !== 'narrow'}<span class="winfo">{info}</span>{/if}
    <span class="acts">
      <ewo-button size="sm" variant="quiet" disabled={!draft?.past.length} title="⌘Z" onclick={undo}>{t('wall.undo')}</ewo-button>
      <ewo-button size="sm" variant="quiet" disabled={!draft?.future.length} title="⇧⌘Z" onclick={redo}>{t('wall.redo')}</ewo-button>
      {#if tab !== 'narrow' && !phone}
        <ewo-button size="sm" disabled={!gaps} title={t('wall.tidyHint')} onclick={tidy}>{t('wall.tidy')}</ewo-button>
      {/if}
      {#if isSet}<button type="button" class="lnk" onclick={() => save(null)}><i class="dot" aria-hidden="true"></i>{t('row.backBuiltIn')}</button>{/if}
    </span>
  </div>

  {#if tab === 'narrow'}
    <p class="hint">{t('wall.phoneHint', { base: wall.narrow.base })}</p>
    {#each spec.groups as group (group.id)}
      {@const ids = wall.narrow.order[group.id] ?? []}
      <section class="card">
        <div class="cardh"><span>{tx(group.label, group.id)}</span><span class="n">{ids.length}</span></div>
        <ewo-reorder label={`${label}: ${tx(group.label, group.id)}`} arrows={!phone} onchange={(e) => e.target === e.currentTarget && order(group.id, [...e.detail.order])}>
          {#each ids as slug, i (slug)}
            <div class="lrow nw" data-key={slug} data-label={name(slug)}>
              <span class="num">{String(i + 1).padStart(2, '0')}</span>
              <span class="ln"><AppIcon {slug} name={name(slug)} size="sm" /><span>{name(slug)}</span></span>
              <span class="acts">
                {#if spec.heights?.length}
                  <ewo-segmented
                    size="sm"
                    label={t('wall.heightOf', { name: name(slug) })}
                    value={String(wall.narrow.heights[slug] ?? wall.narrow.base)}
                    options={spec.heights.map((h) => ({ value: String(h), label: String(h) }))}
                    onchange={(e) => height(slug, Number(e.detail.value))}
                  ></ewo-segmented>
                {/if}
              </span>
            </div>
          {/each}
        </ewo-reorder>
      </section>
    {/each}
  {:else}
    {#each spec.groups as group (group.id)}
      {@const cells = cellsOf(tab, group.id)}
      {@const unplaced = unplacedOf(group.id)}
      <section class="wg">
        <h2 class="grph"><span>{tx(group.label, group.id)}</span><span class="n">{Object.keys(cells).length}</span></h2>
        <ewo-tile-grid
          class="wall"
          class:still={phone}
          label={`${label}: ${tx(group.label, group.id)}`}
          {columns}
          compact
          disabled={phone}
          onchange={(e) => e.target === e.currentTarget && place(group.id, e.detail.layout)}
          ontile-focus={(e) => (selected = e.detail.key)}
        >
          {#each Object.entries(cells) as [slug, r] (slug)}
            <div class="tc" data-key={slug} data-label={name(slug)} data-rect={r.join(' ')} data-min={minOf(slug).join(' ')}>
              <AppIcon {slug} name={name(slug)} size="sm" />
              <span class="bn">{name(slug)}</span>
              <span class="bs">{r[2]}×{r[3]}</span>
            </div>
          {/each}
        </ewo-tile-grid>
        {#if unplaced.length}
          <p class="hint unplaced">
            {t('wall.unplaced', { list: unplaced.map((tile) => tx(tile.label, tile.id)).join(', ') })}
            {#if !phone}<button type="button" class="lnk" onclick={() => placeRest(group.id)}>{t('wall.place')}</button>{/if}
          </p>
        {/if}
      </section>
    {/each}
  {/if}

  {#if changed && draft}
    <div class="apply">
      <p aria-live="polite">
        <b>{tn('wall.unapplied', draft.past.length)}</b>
        {drafts.stale(app.slug, key) ? t('wall.stale') : t('wall.notYet', { name: app.name })}
      </p>
      <span class="acts">
        {#if previewUrl}
          <ewo-button size="sm" variant="quiet" href={previewUrl} target="_blank" title={t('wall.previewHint', { name: app.name })} onclick={() => drafts.flush(app.slug, key)}
            >{t('wall.preview', { name: app.name })} ↗</ewo-button
          >
        {/if}
        <ewo-button size="sm" variant="quiet" onclick={discard}>{t('wall.discard')}</ewo-button>
        <ewo-button size="sm" variant="primary" title="⌘S" onclick={apply}>{t('wall.apply')}</ewo-button>
      </span>
    </div>
  {/if}
</div>

<style>
  .editor {
    display: contents;
  }
  .winfo {
    font-size: 12.5px;
    color: var(--ewo-fg-2);
    flex: 1 1 240px;
    min-width: 0;
  }
  .chips > .acts {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  .wg {
    background: var(--ewo-bg-raised);
    border: 1px solid var(--ewo-line);
    border-radius: var(--ewo-r-sm);
    overflow: hidden;
    padding-bottom: 12px;
  }
  .grph {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 11px 16px;
    font-size: 13px;
    font-weight: 600;
    border-bottom: 1px solid var(--ewo-line);
  }
  .grph .n {
    color: var(--ewo-fg-3);
    font-weight: 500;
    font-size: 12px;
  }
  .wall {
    margin: 12px 12px 0;
  }
  .tc {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    height: 100%;
    font-size: 12.5px;
    font-weight: 500;
  }
  .bn {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .bs {
    flex: none;
    margin-left: auto;
    padding-right: 12px;
    font: 10.5px var(--ewo-mono);
    color: var(--ewo-fg-3);
  }
  .unplaced {
    padding: 10px 12px 0;
  }
  /* A phone shows the grids small and still. */
  .wall.still {
    --ewo-tile-grid-row: 26px;
    --ewo-tile-grid-gap: 3px;
    --ewo-tile-grid-pad: 3px;
  }
  .still .bn,
  .still .bs {
    display: none;
  }
  .still :global(.ic) {
    width: 16px;
    height: 16px;
  }
  .lrow.nw .acts {
    justify-content: flex-end;
  }
  /* A draft to apply: kept in sight at the bottom of the window while the grids scroll by. */
  .apply {
    position: sticky;
    bottom: max(12px, env(safe-area-inset-bottom, 0px));
    z-index: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 9px 10px 9px 16px;
    background: var(--ewo-bg-raised);
    border: 1px solid var(--ewo-line-strong);
    border-radius: var(--ewo-r-sm);
    box-shadow: 0 10px 28px -14px var(--ewo-shadow-color);
  }
  .apply p {
    flex: 1 1 260px;
    min-width: 0;
    font-size: 12.5px;
    color: var(--ewo-fg-2);
  }
  .apply b {
    color: var(--ewo-fg);
    font-weight: 600;
  }
  .apply .acts {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
</style>
