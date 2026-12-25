<!--
  The family's defaults (language, theme, sounds, motion) and who gets what: every app's first look
  for a new visitor, with where each value comes from. A visitor's own choice on their device always
  wins over all of it; an app can keep its own default or have only one.
-->
<script lang="ts">
  import { FAMILY, isFamilyRef, type EnumSpec, type Json } from '../../vendor/ewo/elements/config-core.js';
  import type { AppInfo } from '../lib/api.ts';
  import { data } from '../lib/data.svelte.ts';
  import { router } from '../lib/router.svelte.ts';
  import { FAMILY_KEYS, formatValue, labelOf, optionLabel, resolveOne, tx, type FamilyKey } from '../lib/describe.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
  import SourceBadge from './SourceBadge.svelte';

  const s = $derived(data.state!);
  const fam = $derived(data.values('family'));
  const setHere = $derived(Object.keys(fam).length);
  const motion = FAMILY.motion as EnumSpec;
  const takes = (app: AppInfo, key: FamilyKey) => {
    const spec = app.manifest?.settings[key];
    return !!spec && isFamilyRef(spec);
  };
  const withSounds = $derived(s.apps.filter((a) => takes(a, 'sounds')).length);
  const groups = $derived([
    ...s.groups.map((g) => ({ id: g.id, label: tx(g.label, g.id) })),
    ...(s.apps.some((a) => a.group === 'other') ? [{ id: 'other', label: t('group.other') }] : []),
  ]);

  const cell = (app: AppInfo, key: FamilyKey) => (takes(app, key) ? resolveOne(app.manifest!, key, fam, data.values(app.slug)) : null);
  function follow(key: FamilyKey) {
    const cells = s.apps.map((a) => cell(a, key)).filter((c) => c !== null);
    return { n: cells.filter((c) => c.source === 'family' || c.source === 'built-in').length, all: cells.length };
  }

  /** A short form of a value for a narrow column: "Sys", "DE". */
  function short(key: FamilyKey, value: Json | undefined) {
    if (value === 'system') return t('value.systemShort');
    if (key === 'lang' && typeof value === 'string') return value.toUpperCase();
    return formatValue(FAMILY[key], value);
  }

  // A value equal to the family's built-in is stored as nothing set (the server does the same).
  const setFamily = (key: FamilyKey, value: Json) => data.set('family', key, value === FAMILY[key].default ? null : value);
</script>

<div class="hd">
  <h1 class="h1">{t('nav.family')}</h1>
  <p class="sub">{t('family.sub')}</p>
</div>

<div class="split">
  <section class="card">
    <div class="cardh"><span>{t('family.defaults')}</span><span class="n">{setHere ? t('family.setHere', { count: setHere }) : t('family.allBuiltIn')}</span></div>
    <div class="fam">
      <ewo-settings-basics
        language={(fam.lang as 'system' | 'de' | 'en' | undefined) ?? 'system'}
        theme={(fam.theme as 'system' | 'light' | 'dark' | undefined) ?? 'system'}
        onlanguage-change={(e) => setFamily('lang', e.detail.value)}
        ontheme-change={(e) => setFamily('theme', e.detail.value)}
      ></ewo-settings-basics>
      <ewo-switch row checked={fam.sounds === true} onchange={(e) => setFamily('sounds', e.detail.checked)}>
        {#if 'sounds' in fam}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{labelOf('sounds', FAMILY.sounds)}
        <span slot="hint">{t('family.soundsHint', { count: withSounds })}</span>
      </ewo-switch>
      <div class="frow">
        <span class="name">{#if 'motion' in fam}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}{labelOf('motion', motion)}</span>
        <ewo-segmented
          stretch
          label={labelOf('motion', motion)}
          value={String(fam.motion ?? motion.default)}
          options={motion.options.map((o) => ({ value: String(o), label: optionLabel(motion, o) }))}
          onchange={(e) => setFamily('motion', e.detail.value)}
        ></ewo-segmented>
      </div>
    </div>
  </section>

  <section class="card">
    <div class="cardh"><span>{t('family.who')}</span><span class="n">{t('family.firstLook')}</span></div>
    <ewo-table label={t('family.who')} sticky density="compact" class="mx">
      <table>
        <thead>
          <tr>
            <th>{t('family.app')}</th>
            {#each FAMILY_KEYS as key (key)}
              {@const f = follow(key)}
              <th>{labelOf(key, FAMILY[key])}<small><span class="full">{t('family.follow', f)}</span><span class="short">{f.n}/{f.all}</span></small></th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each groups as group (group.id)}
            {@const apps = s.apps.filter((a) => a.group === group.id)}
            {#if apps.length}
              <tr data-group><th colspan={FAMILY_KEYS.length + 1}>{group.label}</th></tr>
              {#each apps as app (app.slug)}
                <tr>
                  <th scope="row"><a href="/apps/{app.slug}" onclick={router.follow}>{app.name}</a></th>
                  {#each FAMILY_KEYS as key (key)}
                    {@const c = cell(app, key)}
                    {#if !c}
                      <td class="na" title={app.manifest ? t('family.notTaken') : t('family.noManifest')}>–</td>
                    {:else}
                      {@const mine = c.source === 'app' || c.source === 'family'}
                      <td class:chg={mine}>
                        {#if mine}<i class="dot" role="img" aria-label={t('dot.set')}></i>{/if}<span class="full">{formatValue(FAMILY[key], c.value)}</span><span class="short">{short(key, c.value)}</span>
                        <SourceBadge source={c.source} />
                      </td>
                    {/if}
                  {/each}
                </tr>
              {/each}
            {/if}
          {/each}
        </tbody>
      </table>
    </ewo-table>
  </section>

  <p class="legend">
    <span><i class="dot"></i>{t('legend.set')}</span>
    <span><SourceBadge source="app" />{t('legend.app')}</span>
    <span><SourceBadge source="own" />{t('legend.own')}</span>
    <span><SourceBadge source="family" />{t('legend.family')}</span>
    <span><SourceBadge source="built-in" />{t('legend.builtIn')}</span>
    <span><SourceBadge source="fixed" />{t('legend.fixed')}</span>
  </p>
</div>

<style>
  /* A wide page: the defaults stay beside the table, which takes the rest. */
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
  }
  @container page (min-width: 1180px) {
    .split {
      grid-template-columns: minmax(320px, 380px) minmax(0, 1fr);
      align-items: start;
    }
    .split > :first-child {
      grid-row: span 2;
      position: sticky;
      top: 28px;
    }
    .split > .legend {
      grid-column: 2;
    }
  }
  .fam {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px;
  }
  .frow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .frow .name {
    font-size: 14px;
  }
  .frow ewo-segmented {
    flex: none;
    width: min(300px, 62%);
  }
  .fam ewo-segmented::part(option) {
    padding: 0 10px;
  }
  .mx {
    --ewo-table-bg: var(--ewo-bg-raised);
  }
  .mx td,
  .mx th {
    white-space: nowrap;
  }
  .mx th a {
    text-decoration: none;
    font-weight: 500;
  }
  .mx th a:focus-visible {
    outline: var(--ewo-focus);
    outline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .mx th a:hover {
      text-decoration: underline;
      text-underline-offset: 2px;
    }
  }
  .mx td.chg span {
    font-weight: 600;
  }
  .mx td :global(ewo-badge) {
    margin-left: 8px;
  }
  .mx td.na {
    color: var(--ewo-fg-3);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    align-items: center;
    font-size: 12px;
    color: var(--ewo-fg-2);
  }
  .legend span {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  @media (max-width: 759px) {
    .frow {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
    }
    .frow ewo-segmented {
      width: 100%;
    }
    .mx {
      font-size: 12px;
    }
    .mx td :global(ewo-badge) {
      display: flex;
      width: fit-content;
      margin: 2px 0 0;
    }
  }
</style>
