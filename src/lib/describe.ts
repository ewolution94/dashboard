// How settings read on the page: labels, values and changes in words, the pages an app's manifest
// asks for, and dates. Everything comes from the manifests (Folio's config-core); nothing here knows
// a particular app.

import { FAMILY, builtIn, isFamilyRef, resolve, specOf, text, type EnumSpec, type Item, type Json, type LayoutSpec, type Manifest, type SettingSpec, type Source, type Text, type ValueSpec } from '../../vendor/ewo/elements/config-core.js';
import type { AppInfo, State } from './api.ts';
import { locale, t } from './i18n/index.svelte.ts';

export const FAMILY_KEYS = ['lang', 'theme', 'sounds', 'motion'] as const;
export type FamilyKey = (typeof FAMILY_KEYS)[number];
/** Settings big enough for a page of their own (a list, a pick, a wall). */
const BIG = new Set(['order', 'pick', 'items', 'layout']);

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const tx = (value: Text | undefined, fallback = '') => text(value, locale(), fallback);
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-') || 'settings';

export function labelOf(key: string, spec: SettingSpec | ValueSpec | undefined): string {
  if (spec && 'label' in spec && spec.label) return tx(spec.label, key);
  const family = FAMILY[key as FamilyKey];
  return family ? tx(family.label, key) : key;
}

export interface Page {
  id: string;
  title: Text;
  keys: string[];
}

/** An app's layout pages: each group that holds a list, a pick or a layout. */
export function pagesOf(manifest: Manifest | undefined): Page[] {
  const pages = new Map<string, Page>();
  for (const [key, spec] of Object.entries(manifest?.settings ?? {})) {
    if (isFamilyRef(spec) || !BIG.has(spec.type)) continue;
    const title = spec.group ?? spec.label ?? key;
    const id = slugify(text(title, 'en'));
    const page = pages.get(id) ?? { id, title, keys: [] };
    page.keys.push(key);
    pages.set(id, page);
  }
  return [...pages.values()];
}

/** An app's own small settings (switches, choices, numbers, text) by group; flags apart. */
export function ownGroups(manifest: Manifest | undefined): { title: Text | undefined; keys: string[] }[] {
  const groups = new Map<string, { title: Text | undefined; keys: string[] }>();
  for (const [key, spec] of Object.entries(manifest?.settings ?? {})) {
    if (isFamilyRef(spec) || BIG.has(spec.type) || key.startsWith('flags.')) continue;
    const id = spec.group ? text(spec.group, 'en') : '';
    const group = groups.get(id) ?? { title: spec.group, keys: [] };
    group.keys.push(key);
    groups.set(id, group);
  }
  return [...groups.values()];
}

export const flagsOf = (manifest: Manifest | undefined) =>
  Object.entries(manifest?.settings ?? {})
    .filter(([key, spec]) => key.startsWith('flags.') && !isFamilyRef(spec) && spec.type === 'bool')
    .map(([key]) => key);

/** The spec a value of `scope`/`key` was checked against: the family's, or the app's. */
export function specIn(state: State | null, scope: string, key: string): ValueSpec | undefined {
  if (scope === 'family') return FAMILY[key as FamilyKey];
  const spec = state?.apps.find((a) => a.slug === scope)?.manifest?.settings[key];
  return spec ? specOf(key, spec) : undefined;
}

/** What a setting is when nothing is set here: the app's own or built-in default. */
export function baseIn(state: State | null, scope: string, key: string): Json | undefined {
  if (scope === 'family') return FAMILY[key as FamilyKey]?.default;
  const spec = state?.apps.find((a) => a.slug === scope)?.manifest?.settings[key];
  return spec ? builtIn(key, spec) : undefined;
}

/** What a new visitor gets for one of an app's settings, and where it comes from. */
export function resolveOne(manifest: Manifest, key: string, family: Record<string, Json>, app: Record<string, Json>): { value: Json | undefined; source: Source | undefined } {
  const spec = manifest.settings[key];
  if (!spec) return { value: undefined, source: undefined };
  const { values, sources } = resolve({ ...manifest, settings: { [key]: spec } }, { family, app });
  return { value: values[key], source: sources[key] };
}

/** A value as plain data: a pending one may be one of Svelte's proxies. */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const itemLabel = (items: Item[], id: string) => tx(items.find((i) => i.id === id)?.label, id);

export function optionLabel(spec: EnumSpec, option: string | number): string {
  const label = spec.labels?.[String(option)];
  return label ? tx(label) : String(option);
}

/** One value in words, short enough for a table cell. */
export function formatValue(spec: ValueSpec | undefined, value: Json | undefined): string {
  if (value === undefined || value === null) return '–';
  if (!spec) return JSON.stringify(value).slice(0, 60);
  switch (spec.type) {
    case 'bool':
      return value ? t('value.on') : t('value.off');
    case 'enum':
      return optionLabel(spec, value as string | number);
    case 'int':
    case 'number':
      return `${(value as number).toLocaleString(locale())}${spec.unit ? ` ${tx(spec.unit)}` : ''}`;
    case 'text':
      return (value as string) ? `“${(value as string).length > 48 ? `${(value as string).slice(0, 47)}…` : value}”` : t('value.empty');
    case 'pick':
    case 'order':
      return (value as string[]).map((id) => itemLabel(spec.ids, id)).join(', ');
    case 'items':
      return t('value.items', { on: (value as { on?: boolean }[]).filter((i) => i.on !== false).length, count: (value as unknown[]).length });
    case 'layout':
      return t('value.layout');
  }
}

/** The one item that moved between two orders of the same ids, if only one did. */
function moved(before: string[], after: string[]): { id: string; from: number; to: number } | null {
  if (before.length !== after.length) return null;
  for (const id of before) {
    const from = before.indexOf(id);
    const to = after.indexOf(id);
    if (from === to) continue;
    if (same(before.filter((x) => x !== id), after.filter((x) => x !== id))) return { id, from: from + 1, to: to + 1 };
  }
  return null;
}

const place = (r: number[]) => t('value.place', { w: r[2], h: r[3], c: r[0], r: r[1] });

function layoutChanges(spec: LayoutSpec, before: Record<string, any>, after: Record<string, any>) {
  const out: { from: string; to: string }[] = [];
  const name = (slug: string) => itemLabel(spec.tiles, slug);
  for (const grid of Object.keys(spec.grids)) {
    for (const group of spec.groups) {
      const a = before?.[grid]?.[group.id] ?? {};
      const b = after?.[grid]?.[group.id] ?? {};
      for (const slug of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (same(a[slug], b[slug])) continue;
        const where = tx(spec.grids[grid].label, grid);
        out.push({ from: `${name(slug)} ${a[slug] ? place(a[slug]) : '–'}`, to: `${b[slug] ? place(b[slug]) : '–'} (${where})` });
      }
    }
  }
  const ha = before?.narrow?.heights ?? {};
  const hb = after?.narrow?.heights ?? {};
  const base = before?.narrow?.base ?? after?.narrow?.base;
  for (const slug of new Set([...Object.keys(ha), ...Object.keys(hb)])) {
    if (ha[slug] !== hb[slug]) out.push({ from: `${name(slug)} ${ha[slug] ?? base} px`, to: `${hb[slug] ?? base} px (${t('value.phone')})` });
  }
  for (const group of spec.groups) {
    const oa = before?.narrow?.order?.[group.id] ?? [];
    const ob = after?.narrow?.order?.[group.id] ?? [];
    if (same(oa, ob)) continue;
    const m = moved(oa, ob);
    out.push(m ? { from: `${name(m.id)} ${m.from}.`, to: `${m.to}. (${t('value.phone')})` } : { from: '', to: t('value.reordered') });
  }
  return out;
}

/**
 * A change in words, "from → to". A list says which item moved or turned off; several changes at
 * once are counted. `null` stands for nothing set, which reads as the default it falls back to.
 */
export function describeChange(spec: ValueSpec | undefined, before: Json | null, after: Json | null, base: Json | undefined): { from: string; to: string } {
  const a = before ?? base ?? null;
  const b = after ?? base ?? null;
  if (!spec || a === null || b === null) return { from: formatValue(spec, a ?? undefined), to: formatValue(spec, b ?? undefined) };
  if (spec.type === 'order') {
    const m = moved(a as string[], b as string[]);
    if (m) return { from: `${itemLabel(spec.ids, m.id)} ${m.from}.`, to: `${m.to}.` };
    return { from: '', to: t('value.reordered') };
  }
  if (spec.type === 'items') {
    const A = a as { id: string; [k: string]: Json }[];
    const B = b as { id: string; [k: string]: Json }[];
    const parts: { from: string; to: string }[] = [];
    for (const item of B) {
      const old = A.find((i) => i.id === item.id);
      for (const [field, fieldSpec] of Object.entries(spec.fields)) {
        if (old && !same(old[field], item[field])) {
          parts.push({ from: `${itemLabel(spec.ids, item.id)}: ${formatValue(fieldSpec, old[field])}`, to: formatValue(fieldSpec, item[field]) });
        }
      }
    }
    const m = moved(A.map((i) => i.id), B.map((i) => i.id));
    if (m) parts.push({ from: `${itemLabel(spec.ids, m.id)} ${m.from}.`, to: `${m.to}.` });
    else if (!same(A.map((i) => i.id), B.map((i) => i.id))) parts.push({ from: '', to: t('value.reordered') });
    if (parts.length === 1) return parts[0];
    return { from: '', to: t('value.changes', { count: parts.length }) };
  }
  if (spec.type === 'layout') {
    const parts = layoutChanges(spec, a as Record<string, any>, b as Record<string, any>);
    if (parts.length === 1) return parts[0];
    return { from: '', to: t('value.changes', { count: parts.length }) };
  }
  return { from: formatValue(spec, a), to: formatValue(spec, b) };
}

/** A revision's time: "Today 10:43", "Yesterday 21:14", "3 Nov 10:43". */
export function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = (x: Date) => x.toDateString();
  if (day(d) === day(now)) return t('time.today', { time });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(yesterday)) return t('time.yesterday', { time });
  return `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })} ${time}`;
}

/** A date from the ops feed (YYYY-MM-DD): "3 Nov". */
export function day(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

/** Where a change was made, in words: "Family" or the app's name. */
export const scopeName = (state: State | null, scope: string) => (scope === 'family' ? t('nav.family') : (state?.apps.find((a) => a.slug === scope)?.name ?? scope));

export const appBy = (state: State | null, slug: string): AppInfo | undefined => state?.apps.find((a) => a.slug === slug);
