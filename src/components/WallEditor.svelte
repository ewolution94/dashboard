<!--
  A wall of tiles (Atrium's): per width a grid where a tile is dragged to move and by its corner to
  resize, snapping to the cells, and one column for a phone, where the tiles have an order and a
  height. A spot that's taken sends the tile back. Arranging the grids takes a pointer and room, so
  on a phone they're shown, not edited, and the Phone tab opens first (learnings/projects/planum.md:
  the drag rules — pointer capture, every move from the snapshot taken at pointerdown, one commit).
-->
<script lang="ts">
  import { builtIn, check, type LayoutSpec, type Rect } from '../../vendor/ewo/elements/config-core.js';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { clone, itemLabel, labelOf, same, tx } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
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
  let drag = $state<{ group: string; slug: string; from: Rect; to: Rect; bad: boolean } | null>(null);

  const isSet = $derived(data.value(app.slug, key) !== undefined);
  const wall = $derived((check(spec, data.value(app.slug, key)) ?? builtIn(key, spec)) as Wall);
  const label = $derived(labelOf(key, spec));
  const columns = $derived(tab === 'narrow' ? 1 : spec.grids[tab].columns);
  const name = (slug: string) => itemLabel(spec.tiles, slug);
  const minOf = (slug: string) => spec.tiles.find((tile) => tile.id === slug)?.min ?? [1, 1];
  const cellsOf = (grid: string, group: string): Cells => wall[grid]?.[group] ?? {};
  const rowsOf = (cells: Cells) => Math.max(0, ...Object.values(cells).map((r) => r[1] + r[3] - 1));
  const area = (r: Rect) => `${r[1]} / ${r[0]} / span ${r[3]} / span ${r[2]}`;
  const overlaps = (cells: Cells, slug: string, r: Rect) =>
    Object.entries(cells).some(([s, o]) => s !== slug && r[0] < o[0] + o[2] && o[0] < r[0] + r[2] && r[1] < o[1] + o[3] && o[1] < r[1] + r[3]);
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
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

  function place(group: string, slug: string, r: Rect) {
    const next = clone(wall);
    next[tab][group][slug] = r;
    data.set(app.slug, key, next);
  }

  function down(event: PointerEvent, group: string, slug: string) {
    if (phone || event.button > 0) return;
    event.preventDefault();
    const tile = event.currentTarget as HTMLElement;
    const grid = tile.parentElement!;
    const cells = cellsOf(tab, group);
    const from = [...cells[slug]] as Rect;
    const cols = columns;
    const rows = Number(grid.dataset.rows);
    const box = grid.getBoundingClientRect();
    const at = (x: number, y: number) => [Math.floor(((x - box.left) / box.width) * cols) + 1, Math.floor(((y - box.top) / box.height) * rows) + 1];
    const resize = !!(event.target as Element).closest('.rz');
    const [c0, r0] = at(event.clientX, event.clientY);
    const offset = [c0 - from[0], r0 - from[1]];
    const [mw, mh] = minOf(slug);
    selected = slug;
    drag = { group, slug, from, to: from, bad: false };
    try {
      tile.setPointerCapture(event.pointerId);
    } catch {}

    const move = (e: PointerEvent) => {
      if (!drag) return;
      const [c, r] = at(e.clientX, e.clientY);
      const to: Rect = resize
        ? [from[0], from[1], clamp(c - from[0] + 1, mw, cols - from[0] + 1), clamp(r - from[1] + 1, mh, rows - from[1] + 1)]
        : [clamp(c - offset[0], 1, cols - from[2] + 1), clamp(r - offset[1], 1, rows - from[3] + 1), from[2], from[3]];
      if (!same(to, drag.to)) drag = { ...drag, to, bad: overlaps(cells, slug, to) };
    };
    const up = () => {
      tile.removeEventListener('pointermove', move);
      tile.removeEventListener('pointerup', up);
      tile.removeEventListener('pointercancel', up);
      const done = drag;
      drag = null;
      if (!done || same(done.to, done.from)) return;
      if (done.bad) toast(t('wall.taken'));
      else place(group, slug, done.to);
    };
    tile.addEventListener('pointermove', move);
    tile.addEventListener('pointerup', up);
    tile.addEventListener('pointercancel', up);
  }

  /** Arrow keys move the focused tile a cell; with Shift they resize it. */
  function nudge(event: KeyboardEvent, group: string, slug: string) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || phone) return;
    event.preventDefault();
    selected = slug;
    const cells = cellsOf(tab, group);
    const r = cells[slug];
    const [mw, mh] = minOf(slug);
    const to: Rect = event.shiftKey ? [r[0], r[1], r[2] + step[0], r[3] + step[1]] : [r[0] + step[0], r[1] + step[1], r[2], r[3]];
    if (to[0] < 1 || to[1] < 1 || to[2] < mw || to[3] < mh || to[0] + to[2] - 1 > columns || to[3] > 50) return;
    if (overlaps(cells, slug, to)) toast(t('wall.taken'));
    else place(group, slug, to);
  }

  function height(slug: string, h: number) {
    const next = clone(wall);
    if (h === next.narrow.base) delete next.narrow.heights[slug];
    else next.narrow.heights[slug] = h;
    data.set(app.slug, key, next);
  }

  function order(group: string, ids: string[]) {
    const next = clone(wall);
    next.narrow.order[group] = ids;
    data.set(app.slug, key, next);
  }
</script>

<div class="chips">
  <ewo-segmented label={t('wall.width')} value={tab} options={tabs} onchange={(e) => ((tab = e.detail.value), (selected = null))}></ewo-segmented>
  {#if tab !== 'narrow'}<span class="winfo">{info}</span>{/if}
  {#if isSet}<button type="button" class="lnk" onclick={() => data.set(app.slug, key, null)}><i class="dot" aria-hidden="true"></i>{t('row.backBuiltIn')}</button>{/if}
</div>

{#if tab === 'narrow'}
  <p class="hint">{t('wall.phoneHint', { base: wall.narrow.base })}</p>
  {#each spec.groups as group (group.id)}
    {@const ids = wall.narrow.order[group.id] ?? []}
    <section class="card">
      <div class="cardh"><span>{tx(group.label, group.id)}</span><span class="n">{ids.length}</span></div>
      <ewo-reorder label={`${label}: ${tx(group.label, group.id)}`} arrows={!phone} onchange={(e) => order(group.id, [...e.detail.order])}>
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
    {@const rows = Math.max(1, rowsOf(cells) + (phone ? 0 : 1))}
    {@const unplaced = spec.tiles.filter((tile) => tile.group === group.id && !(tile.id in cells))}
    <section class="wg">
      <h2 class="grph"><span>{tx(group.label, group.id)}</span><span class="n">{Object.keys(cells).length}</span></h2>
      <div class="wall" class:still={phone} data-rows={rows} style:--cols={columns} style:--rows={rows}>
        {#each Array.from({ length: rows * columns }, (_, i) => i) as i (i)}
          <i class="cell" style:grid-area="{Math.floor(i / columns) + 1} / {(i % columns) + 1}"></i>
        {/each}
        {#each Object.entries(cells) as [slug, r] (slug)}
          <div
            class="blk"
            class:sel={selected === slug}
            class:lift={drag?.slug === slug && !same(drag.to, drag.from)}
            style:grid-area={area(r)}
            role="button"
            tabindex={phone ? -1 : 0}
            aria-disabled={phone}
            aria-label={t('wall.tile', { name: name(slug), w: r[2], h: r[3], c: r[0], r: r[1] })}
            onpointerdown={(e) => down(e, group.id, slug)}
            onkeydown={(e) => nudge(e, group.id, slug)}
            onfocus={() => (selected = slug)}
          >
            <AppIcon {slug} name={name(slug)} size="sm" />
            <span class="bn">{name(slug)}</span>
            <span class="bs">{r[2]}×{r[3]}</span>
            {#if !phone}<i class="rz"></i>{/if}
          </div>
        {/each}
        {#if drag && drag.group === group.id && !same(drag.to, drag.from)}
          <div class="ghost" class:bad={drag.bad} style:grid-area={area(drag.to)}></div>
        {/if}
      </div>
      {#if unplaced.length}<p class="hint unplaced">{t('wall.unplaced', { list: unplaced.map((tile) => tx(tile.label, tile.id)).join(', ') })}</p>{/if}
    </section>
  {/each}
{/if}

<style>
  .winfo {
    font-size: 12.5px;
    color: var(--ewo-fg-2);
    flex: 1 1 240px;
    min-width: 0;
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
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), var(--rh, 40px));
    gap: 4px;
    position: relative;
    margin: 12px 12px 0;
  }
  .cell {
    pointer-events: none;
    border: 1px dashed var(--ewo-line-strong);
    border-radius: 5px;
    opacity: 0.6;
  }
  .blk {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    z-index: 1;
    padding: 6px;
    background: var(--ewo-bg-raised);
    border: 1px solid var(--ewo-line-strong);
    border-radius: var(--ewo-r-xs);
    font-size: 12.5px;
    font-weight: 500;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.06);
  }
  .blk:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: 1px;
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
  .blk.sel {
    border-color: var(--ewo-fg);
    box-shadow: 0 0 0 1px var(--ewo-fg);
  }
  .blk.lift {
    opacity: 0.45;
  }
  .rz {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 18px;
    height: 18px;
    cursor: nwse-resize;
  }
  .rz::after {
    content: '';
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 7px;
    height: 7px;
    border-right: 2px solid var(--ewo-fg-3);
    border-bottom: 2px solid var(--ewo-fg-3);
  }
  .ghost {
    pointer-events: none;
    z-index: 2;
    border: 2px dashed var(--ewo-fg);
    border-radius: var(--ewo-r-xs);
    background: color-mix(in oklab, var(--ewo-fg) 6%, transparent);
  }
  .ghost.bad {
    border-color: var(--ewo-bad);
    background: color-mix(in oklab, var(--ewo-bad) 10%, transparent);
  }
  .unplaced {
    padding: 10px 12px 0;
  }
  /* A phone shows the grids small and still. */
  .wall.still {
    --rh: 26px;
    gap: 3px;
  }
  .still .blk {
    padding: 3px;
    cursor: default;
    touch-action: auto;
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
</style>
