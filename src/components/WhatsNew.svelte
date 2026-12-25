<!--
  What's new's notes (plans/whats-new.md, Phase 4): every release note the landing's What's new page
  shows (ewolution.cloud/changes/), newest first. Hide one there, or reword it; "As shipped" takes the
  wording back. Census keeps the notes and the corrections and applies them itself (server/notes.mjs),
  so the deploy message and the Errors page still quote each note as it shipped.
  Tell visitors picks a note for an update notice; more of the same app's notes join it, and the bar at
  the bottom opens the notice with one line each (an app has one live notice, so they go out together).
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { toast } from '../../vendor/ewo/elements/toaster.js';
  import { fixNote, getNotes, type WhatsNewNote } from '../lib/api.ts';
  import { when } from '../lib/describe.ts';
  import { t, type MessageKey } from '../lib/i18n/index.svelte.ts';
  import { leave } from '../lib/leave.svelte.ts';
  import { SignedOut } from '../lib/session.ts';
  import AppIcon from './AppIcon.svelte';
  import Notices from './Notices.svelte';

  type Show = 'all' | 'hidden' | 'edited';
  const MAX = 300;

  let notes = $state.raw<WhatsNewNote[]>([]);
  let loaded = $state(false);
  let failed = $state(false);
  let show = $state<Show>('all');
  let query = $state('');
  let editing = $state<string | null>(null);
  let draft = $state('');
  let busy = $state<string | null>(null);
  /** The update notices above the list, and the apps that take them. */
  let notices: ReturnType<typeof Notices> | undefined = $state();
  let noticeApps = $state<string[]>([]);
  let field: HTMLElement | undefined = $state();
  /** Notes picked for one notice: one app's, in the order picked. */
  const PICK_MAX = 6;
  let pick = $state<{ app: string; keys: string[] } | null>(null);
  const picked = $derived(pick ? pick.keys.map((k) => notes.find((n) => keyOf(n) === k)).filter((n): n is WhatsNewNote => !!n) : []);
  const pickName = $derived(picked[0]?.label ?? pick?.app ?? '');
  function toggle(n: WhatsNewNote) {
    const key = keyOf(n);
    if (!pick || pick.app !== n.site) pick = { app: n.site, keys: [key] };
    else if (pick.keys.includes(key)) pick = pick.keys.length > 1 ? { ...pick, keys: pick.keys.filter((k) => k !== key) } : null;
    else if (pick.keys.length < PICK_MAX) pick = { ...pick, keys: [...pick.keys, key] };
  }
  function write() {
    if (!pick || !picked.length) return;
    notices?.start(pick.app, picked.map((n) => ({ note: n.note, text: n.text })), () => (pick = null));
  }

  const keyOf = (n: WhatsNewNote) => `${n.deploy}:${n.note}`;
  const inShow = (n: WhatsNewNote, s: Show) => (s === 'all' ? true : s === 'hidden' ? n.hidden : n.text !== null);
  function matches(n: WhatsNewNote) {
    const q = query.trim().toLowerCase();
    return !q || n.label.toLowerCase().includes(q) || n.site.includes(q) || n.note.toLowerCase().includes(q) || (n.text ?? '').toLowerCase().includes(q);
  }
  const shown = $derived(notes.filter((n) => inShow(n, show) && matches(n)));
  const count = (s: Show) => notes.filter((n) => inShow(n, s)).length;
  const showOptions = $derived((['all', 'hidden', 'edited'] as Show[]).map((value) => ({ value, label: `${t(`notes.show.${value}` as MessageKey)} ${count(value)}` })));
  const clean = $derived(draft.trim().replace(/\s+/g, ' '));

  /** The note being reworded says something new that isn't saved. */
  const reworded = () => {
    const note = editing !== null && notes.find((n) => keyOf(n) === editing);
    return !!note && clean !== (note.text ?? note.note);
  };
  $effect(() => leave.hold(reworded));

  let ask = 0;
  async function load() {
    // Only the newest question's answer counts, and none from before a change (save).
    const mine = ++ask;
    try {
      const got = await getNotes();
      if (mine !== ask) return;
      notes = got.notes;
      failed = false;
    } catch {
      if (mine === ask) failed = true;
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void load();
    const timer = setInterval(() => document.visibilityState === 'visible' && editing === null && busy === null && void load(), 60_000);
    return () => clearInterval(timer);
  });

  async function save(note: WhatsNewNote, change: { hidden?: boolean; text?: string | null }, done: string) {
    if (busy) return;
    const key = keyOf(note);
    busy = key;
    try {
      const { note: saved } = await fixNote(note, change);
      ask++;
      notes = notes.map((n) => (keyOf(n) === key ? saved : n));
      if (change.text !== undefined && editing === key) editing = null;
      toast(done);
    } catch (error) {
      if (!(error instanceof SignedOut)) toast(t('toast.failed'), { tone: 'bad' });
    } finally {
      busy = null;
    }
  }

  const startEdit = (note: WhatsNewNote) => (reworded() ? leave.try(() => void edit(note)) : void edit(note));

  async function edit(note: WhatsNewNote) {
    editing = keyOf(note);
    draft = note.text ?? note.note;
    await tick();
    field?.focus();
  }

  function reword(note: WhatsNewNote) {
    if (!clean) return;
    if (clean === (note.text ?? note.note)) {
      editing = null;
      return;
    }
    void save(note, { text: clean }, clean === note.note ? t('notes.restored') : t('notes.saved'));
  }
</script>

<div class="head">
  <div class="hd">
    <h1 class="h1">{t('nav.whatsNew')}</h1>
    <p class="sub">{t('notes.sub')}</p>
  </div>
  <ewo-button href="https://ewolution.cloud/changes/" target="_blank">
    {t('notes.open')}
    <svg class="out" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5h6.5V10M12.5 3.5 4 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
  </ewo-button>
</div>

<Notices bind:this={notices} bind:apps={noticeApps} />

<div class="chips">
  <div class="scrollx"><ewo-segmented label={t('notes.showLabel')} value={show} options={showOptions} onchange={(e) => ((show = e.detail.value as Show), reworded() || (editing = null))}></ewo-segmented></div>
</div>
<div class="tools">
  <ewo-field class="search" type="search" size="sm" nolabel label={t('notes.search')} placeholder={t('notes.search')} value={query} oninput={(e) => (query = e.detail.value)}></ewo-field>
</div>

<section class="card">
  <div class="cardh"><span>{t('notes.items')}</span>{#if notes.length}<span class="n">{t('notes.shown', { shown: count('all') - count('hidden'), all: count('all') })}</span>{/if}</div>
  {#if failed && !notes.length}
    <ewo-empty compact tone="bad" heading={t('notes.failed')}>
      {t('notes.failedHint')}
      <ewo-button slot="actions" size="sm" onclick={load}>{t('load.retry')}</ewo-button>
    </ewo-empty>
  {:else if loaded && !notes.length}
    <ewo-empty compact heading={t('notes.none')}>{t('notes.noneBody')}</ewo-empty>
  {:else if loaded && !shown.length}
    <ewo-empty compact heading={t('notes.noneHere')}>{t('notes.noneHereBody')}</ewo-empty>
  {:else}
    <ul class="list">
      {#each shown as n (keyOf(n))}
        {@const key = keyOf(n)}
        {@const open = editing === key}
        {@const inPick = !!pick?.keys.includes(key)}
        <li class="it" class:hidden={n.hidden} class:busy={busy === key} class:picked={inPick}>
          <span class="app"><AppIcon slug={n.site} name={n.label} size="sm" /><span class="nm">{n.label}</span></span>
          <div class="body">
            {#if open}
              <form
                class="edit"
                onsubmit={(e) => {
                  e.preventDefault();
                  reword(n);
                }}
              >
                <ewo-field
                  bind:this={field}
                  multiline
                  autogrow
                  rows={2}
                  maxlength={MAX}
                  counter
                  label={t('notes.wording')}
                  hint={t('notes.wordingHint')}
                  value={draft}
                  oninput={(e) => (draft = e.detail.value)}
                  onkeydown={(e) => {
                    if (e.key === 'Escape') editing = null;
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      reword(n);
                    }
                  }}
                ></ewo-field>
                <div class="acts">
                  <ewo-button size="sm" variant="primary" disabled={!clean || busy === key} onclick={() => reword(n)}>{t('notes.save')}</ewo-button>
                  <ewo-button size="sm" variant="quiet" onclick={() => (editing = null)}>{t('notes.cancel')}</ewo-button>
                </div>
              </form>
            {:else}
              <p class="txt">{n.text ?? n.note}</p>
            {/if}
            {#if n.text !== null}
              <p class="orig"><span class="lab">{t('notes.shipped')}</span> {n.note}</p>
            {/if}
          </div>
          <div class="meta">
            {#if n.hidden}<ewo-badge size="sm" variant="outline" tone="neutral">{t('notes.hiddenBadge')}</ewo-badge>{/if}
            {#if n.text !== null && !n.hidden}<ewo-badge size="sm" variant="soft" tone="info">{t('notes.editedBadge')}</ewo-badge>{/if}
            <span class="when">{when(new Date(n.at).toISOString())}</span>
          </div>
          {#if !open}
            <div class="ops">
              {#if noticeApps.includes(n.site)}
                {#if inPick}
                  <ewo-button size="sm" label={t('notices.picked')} aria-pressed="true" onclick={() => toggle(n)}>
                    <span slot="start" class="ic"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
                    {t('notices.picked')}
                  </ewo-button>
                {:else if pick?.app === n.site}
                  <ewo-button size="sm" disabled={pick.keys.length >= PICK_MAX} title={pick.keys.length >= PICK_MAX ? t('notices.pickFull') : undefined} onclick={() => toggle(n)}>
                    <span slot="start" class="ic"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg></span>
                    {t('notices.pickAdd')}
                  </ewo-button>
                {:else if !pick}
                  <ewo-button size="sm" variant="quiet" onclick={() => toggle(n)}>{t('notices.from')}</ewo-button>
                {/if}
              {/if}
              <ewo-button size="sm" variant="quiet" onclick={() => startEdit(n)}>{t('notes.edit')}</ewo-button>
              {#if n.text !== null}
                <ewo-button size="sm" variant="quiet" onclick={() => save(n, { text: null }, t('notes.restored'))}>{t('notes.restore')}</ewo-button>
              {/if}
              <ewo-button size="sm" variant="quiet" onclick={() => save(n, { hidden: !n.hidden }, n.hidden ? t('notes.unhidden') : t('notes.hidden'))}>
                {n.hidden ? t('notes.show') : t('notes.hide')}
              </ewo-button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#if pick && picked.length}
  <div class="pickbar" role="region" aria-label={t('notices.heading')}>
    <span class="pk"><AppIcon slug={pick.app} name={pickName} size="sm" /><span>{picked.length === 1 ? t('notices.pickBarOne', { app: pickName }) : t('notices.pickBar', { n: picked.length, app: pickName })}</span></span>
    <span class="pa">
      <ewo-button size="sm" variant="quiet" onclick={() => (pick = null)}>{t('notices.pickCancel')}</ewo-button>
      <ewo-button size="sm" variant="primary" onclick={write}>
        {t('notices.pickWrite')}
        <span slot="end" class="ic"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
      </ewo-button>
    </span>
  </div>
{/if}

<style>
  .pickbar {
    position: sticky;
    bottom: max(12px, env(safe-area-inset-bottom));
    z-index: 5;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin-top: 4px;
    padding: 10px 12px 10px 14px;
    background: var(--ewo-bg-raised);
    border: 1px solid var(--ewo-line-strong);
    border-radius: var(--ewo-r-lg, 16px);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 10px 30px rgb(0 0 0 / 0.16);
  }
  .pk {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 13.5px;
    font-weight: 600;
  }
  .pa {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  .pickbar svg,
  .ic {
    display: inline-flex;
  }
  .ic,
  .ic svg {
    width: 14px;
    height: 14px;
  }
  .it.picked {
    background: var(--ewo-fill);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px 24px;
  }
  .head > .hd {
    flex: 1 1 320px;
    min-width: 0;
  }
  .out {
    width: 14px;
    height: 14px;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .search {
    flex: 1;
    max-width: 360px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .it {
    display: grid;
    grid-template-columns: minmax(110px, 150px) minmax(0, 1fr) auto;
    grid-template-areas: 'app body meta' 'app body ops';
    align-items: start;
    gap: 6px 16px;
    padding: 12px 16px;
    transition: opacity 0.2s;
  }
  .it + .it {
    border-top: 1px solid var(--ewo-line);
  }
  .it.busy {
    opacity: 0.55;
  }
  .app {
    grid-area: app;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-weight: 600;
    font-size: 13px;
    padding-top: 1px;
  }
  .nm {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    grid-area: body;
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .txt {
    line-height: 1.5;
    max-width: 75ch;
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }
  .hidden .txt {
    color: var(--ewo-fg-3);
    text-decoration: line-through;
    text-decoration-color: color-mix(in oklab, var(--ewo-fg-3) 60%, transparent);
  }
  .hidden .app {
    color: var(--ewo-fg-3);
  }
  .orig {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--ewo-fg-3);
    max-width: 75ch;
  }
  .lab {
    font: 500 10.5px/1 var(--ewo-mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    margin-right: 4px;
  }
  .meta {
    grid-area: meta;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .when {
    font-size: 12px;
    color: var(--ewo-fg-3);
    white-space: nowrap;
  }
  .ops {
    grid-area: ops;
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 2px;
  }
  .edit {
    display: grid;
    gap: 8px;
    max-width: 75ch;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  /* Beside the buttons a sentence needs a wide page; below that it has a line of its own. */
  @media (max-width: 1180px) {
    .it {
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: 'app meta' 'body body' 'ops ops';
      gap: 8px 10px;
      padding: 12px 14px;
    }
    .ops {
      justify-content: flex-start;
      margin-left: -8px;
    }
  }
  @media (max-width: 759px) {
    .tools {
      flex-wrap: wrap;
    }
    .search {
      max-width: none;
    }
  }
</style>
