<!--
  Revisions in Folio's table, newest first: when, where (unless the page is one app's), which
  setting, the change in words, and Revert, which puts the value before it back as a new change.
  On a phone each revision folds into two columns, Revert on the right.
-->
<script lang="ts">
  import type { Revision } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { baseIn, describeChange, labelOf, scopeName, specIn, when } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import { doubled } from '../lib/press.ts';

  let { items, where = true, label }: { items: Revision[]; where?: boolean; label: string } = $props();

  function described(r: Revision) {
    const spec = specIn(data.state, r.scope, r.key);
    return { what: labelOf(r.key, spec), ...describeChange(spec, r.before, r.after, baseIn(data.state, r.scope, r.key)) };
  }
</script>

<ewo-table {label} class="hist" class:nowhere={!where}>
  <table>
    <thead>
      <tr>
        <th>{t('history.when')}</th>
        {#if where}<th>{t('history.where')}</th>{/if}
        <th>{t('history.setting')}</th>
        <th>{t('history.change')}</th>
        <th><span class="vh">{t('history.actions')}</span></th>
      </tr>
    </thead>
    <tbody>
      {#each items as r (r.id)}
        {@const d = described(r)}
        <tr>
          <td class="at"><time datetime={r.at}>{when(r.at)}</time></td>
          {#if where}
            <td class="wh">
              {#if r.scope === 'family'}<a href="/family" onclick={router.follow}>{t('nav.family')}</a>
              {:else}<a href="/apps/{r.scope}" onclick={router.follow}>{scopeName(data.state, r.scope)}</a>{/if}
            </td>
          {/if}
          <td class="what">
            <span>{d.what}</span>
            {#if r.reverts}<small>{t('history.reverts', { id: r.reverts })}</small>{/if}
          </td>
          <td class="ch">{#if d.from}<s>{d.from}</s><span class="ar" aria-hidden="true">→</span>{/if}<b>{d.to}</b></td>
          <td class="act"><ewo-button size="sm" onclick={(e) => doubled(e) || data.revert(r)}>{t('history.revert')}</ewo-button></td>
        </tr>
      {/each}
    </tbody>
  </table>
</ewo-table>

<style>
  .hist {
    --ewo-table-bg: var(--ewo-bg-raised);
  }
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .at {
    white-space: nowrap;
    color: var(--ewo-fg-3);
    font-size: 12px;
    width: 1%;
  }
  .wh {
    white-space: nowrap;
    font-weight: 500;
  }
  .wh a {
    text-decoration: none;
  }
  .wh a:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .wh a:hover {
      text-decoration: underline;
      text-underline-offset: 2px;
    }
  }
  .what span {
    display: block;
  }
  .what small {
    color: var(--ewo-fg-3);
    font-size: 11.5px;
  }
  .ch {
    overflow-wrap: anywhere;
  }
  .ch s {
    color: var(--ewo-fg-3);
  }
  .ar {
    margin-inline: 5px;
    color: var(--ewo-fg-3);
  }
  .act {
    width: 1%;
    text-align: end;
  }

  /* A phone: each revision two columns, the text on the left, Revert on the right. */
  @media (max-width: 759px) {
    .hist :global(thead) {
      display: none;
    }
    /* When; where and which setting on one line; the change; Revert on the right throughout. */
    .hist tr {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 2px 6px;
      padding: 10px 12px;
      border-top: 1px solid var(--ewo-line);
    }
    .hist tbody tr:first-child {
      border-top: 0;
    }
    .hist td {
      grid-column: 1 / 3;
      padding: 0;
      border: 0;
      width: auto;
    }
    .hist td.wh {
      grid-column: 1;
    }
    .hist td.wh::after {
      content: ' ·';
      color: var(--ewo-fg-3);
    }
    .hist td.wh + td.what {
      grid-column: 2;
    }
    .hist td.act {
      grid-column: 3;
      grid-row: 1 / span 3;
      align-self: center;
    }
  }
</style>
