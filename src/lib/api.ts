// The page's side of server/api.mjs. Same-origin fetches carry Sec-Fetch-Site, which the server
// requires for every change.

import { request } from './session.ts';
import type { Json, Manifest, Text } from '../../vendor/ewo/elements/config-core.js';
import type { Row, RowLang } from '../../widget/row-texts.ts';

export interface AppInfo {
  slug: string;
  name: string;
  host: string;
  group: string;
  repo?: string;
  /** Where the app shows a draft before it's applied, with `{id}` for the draft's (Atrium's ?draft=). */
  preview?: string;
  manifest?: Manifest;
  problems?: string[];
  announcedAt?: string;
  /** When the app last asked for its values (since Dashboard started). */
  seen: { at: string; etag: string } | null;
  /** The app has the feedback button (it relays /_f.js); the owner can switch it off there. */
  feedback?: boolean;
  /** Error reports on without a choice made on the Error reports page (the rollout sets it app by app). */
  errors?: boolean;
  /** Only for an app that isn't in the catalogue: why it can't be forgotten, or null when it can. */
  keep?: Keep | null;
}

export type Keep = 'running' | 'starting' | 'has-values';

export interface Ops {
  status?: 'up' | 'down' | 'unknown';
  deploy?: { at: string; note: string };
}

export interface State {
  /** `short` names a group where room is tight (the overview's filter). */
  groups: { id: string; label: Text; short?: Text }[];
  apps: AppInfo[];
  values: Record<string, Record<string, Json>>;
  revs: Record<string, Record<string, number>>;
  rev: number;
  ops: Record<string, Ops>;
  /** Feedback items by status (only the top-level ones: a merged report counts with its item). */
  feedback?: FeedbackCounts;
  /** The apps where the feedback button is switched off. */
  feedbackOff?: string[];
  /** Error groups by status. */
  errors?: ErrorCounts;
  /** The apps whose pages send their script errors. */
  errorsOn?: string[];
  /** The coffee row: the page it leads to ('' for none yet) and the apps where it's switched on. */
  coffee?: { url: string; on: string[] };
  /** The owner's own words for the two rows; what's missing says the default (widget/row-texts.ts). */
  texts?: Partial<Record<Row, Partial<Record<RowLang, string>>>>;
}

export type ErrorStatus = 'new' | 'seen' | 'fixed' | 'ignored' | 'regressed';
export type ErrorCounts = Record<ErrorStatus, number>;

export interface ErrorFrame {
  file: string;
  fn?: string;
  line?: number;
  col?: number;
}

export interface ErrorOccurrence {
  at: string;
  count: number;
  version: string | null;
  message?: string;
  frames?: ErrorFrame[];
  path?: string;
  viewport?: string;
  lang?: string;
  browser?: string;
  online?: boolean;
  openFor?: number;
}

export interface ErrorGroup {
  id: number;
  app: string;
  type: 'error' | 'rejection' | 'chunk';
  message: string;
  file: string | null;
  fn: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
  status: ErrorStatus;
  note: string;
  fixedAt: string | null;
  regressedAt: string | null;
  updatedAt: string;
  /** Errors per hour over the 30 days kept: [ISO hour, count]. */
  hours: [string, number][];
  occurrences: ErrorOccurrence[];
}

export interface ErrorFacts {
  total: number;
  pages: [string, number][];
  browsers: [string, number][];
  screens: [string, number][];
  versions: [string, number][];
  online: number | null;
  openFor: number | null;
}

export interface ErrorDetail extends Omit<ErrorGroup, 'hours'> {
  /** Every occurrence kept: [ISO time, count]. */
  times: [string, number][];
  facts: ErrorFacts;
  bug: { id: number; status: FeedbackStatus; text: string } | null;
}

export interface Deploy {
  app: string;
  at: string;
  ok: boolean;
  notes: string[];
  /** Errors on the app's pages the day before, and since (to its next deploy or now). */
  before: number;
  since: number;
}

export type FeedbackKind = 'bug' | 'idea';
export type FeedbackStatus = 'new' | 'planned' | 'done' | 'wont';
export type FeedbackCounts = Record<FeedbackStatus, number>;

export interface FeedbackReport {
  id: number;
  at: string;
  app: string;
  kind: FeedbackKind;
  text: string;
  contact: string | null;
  context: { path: string; viewport: string; lang: string; theme: string; browser: string; errors?: string[] };
}

/** A report and those merged into it: its own first. */
export interface FeedbackItem {
  id: number;
  app: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  note: string;
  at: string;
  /** The newest report's time. */
  last: string;
  updatedAt: string;
  closedAt: string | null;
  apps: string[];
  reports: FeedbackReport[];
}

export interface Revision {
  id: number;
  at: string;
  scope: string;
  key: string;
  before: Json | null;
  after: Json | null;
  reverts: number | null;
  by: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await request(path, { ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, typeof body.error === 'string' ? body.error : `http-${res.status}`, body);
  return body as T;
}

export const getState = () => call<State>('/api/state');

export function getHistory({ scope, before, limit }: { scope?: string; before?: number; limit?: number } = {}) {
  const q = new URLSearchParams();
  if (scope) q.set('scope', scope);
  if (before) q.set('before', String(before));
  if (limit) q.set('limit', String(limit));
  return call<{ items: Revision[]; total: number }>(`/api/history${q.size ? `?${q}` : ''}`);
}

export const putValue = (scope: string, key: string, value: Json | null, since: number) =>
  call<{ ok: true; revision: Revision | null }>(`/api/values/${encodeURIComponent(scope)}/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value, since }) });

export const revert = (id: number) => call<{ ok: true; revision: Revision | null }>(`/api/revert/${id}`, { method: 'POST', body: '{}' });

/** A draft for the app's preview: replaced whole each time, gone with dropDraft. */
export const putDraft = (id: string, scope: string, key: string, value: Json | null) =>
  call<{ ok: true }>(`/api/drafts/${id}`, { method: 'PUT', body: JSON.stringify({ scope, key, value }) });

export const getFeedback = () => call<{ items: FeedbackItem[]; counts: FeedbackCounts }>('/api/feedback');

export const updateFeedback = (id: number, change: { status?: FeedbackStatus; kind?: FeedbackKind; note?: string }) =>
  call<{ ok: true }>(`/api/feedback/${id}`, { method: 'PATCH', body: JSON.stringify(change) });

export const mergeFeedback = (id: number, into: number) => call<{ ok: true }>(`/api/feedback/${id}/merge`, { method: 'POST', body: JSON.stringify({ into }) });

export const splitFeedback = (id: number) => call<{ ok: true }>(`/api/feedback/${id}/split`, { method: 'POST', body: '{}' });

export const putFeedbackButton = (slug: string, show: boolean) => call<{ ok: true }>(`/api/feedback/button/${encodeURIComponent(slug)}`, { method: 'PUT', body: JSON.stringify({ show }) });

export const putCoffee = (slug: string, show: boolean) => call<{ ok: true }>(`/api/coffee/${encodeURIComponent(slug)}`, { method: 'PUT', body: JSON.stringify({ show }) });

export const putCoffeePage = (url: string) => call<{ ok: true; url: string }>('/api/coffee', { method: 'PUT', body: JSON.stringify({ url }) });

export const putRowText = (row: Row, lang: RowLang, text: string) => call<{ ok: true; text: string }>(`/api/texts/${row}`, { method: 'PUT', body: JSON.stringify({ lang, text }) });

/** One of What's new's notes (Census's /v1/notes, through /api/notes). The deploy and the shipped sentence are its key. */
export interface WhatsNewNote {
  deploy: number;
  note: string;
  site: string;
  label: string;
  /** When the deploy went live, ms. */
  at: number;
  hidden: boolean;
  /** The public wording when changed here; null: as it shipped. */
  text: string | null;
}

export const getNotes = () => call<{ notes: WhatsNewNote[] }>('/api/notes');

export const fixNote = (note: WhatsNewNote, change: { hidden?: boolean; text?: string | null }) =>
  call<{ note: WhatsNewNote }>('/api/notes', { method: 'PUT', body: JSON.stringify({ deploy: note.deploy, note: note.note, ...change }) });

export type NoticeStyle = 'banner' | 'dialog';
export interface NoticeWords {
  style: NoticeStyle;
  title: { en: string; de?: string };
  /** One text, or (several release notes at once) two to six lines in its place. */
  body?: { en: string; de?: string };
  lines?: { en: string; de?: string }[];
  /** A path in the app its button opens. */
  href?: string;
}
/** An update notice: shown once in the app, to people who used it before (server/notices.mjs). */
export interface UpdateNotice extends NoticeWords {
  id: number;
  app: string;
  at: string;
  live: boolean;
  endedAt: string | null;
}

/** Words an app brought with its release, for the release note they belong to. */
export interface NoticeDraft extends Omit<NoticeWords, 'style' | 'body' | 'lines'> {
  note: string;
  body: { en: string; de?: string };
}

export const getNotices = () => call<{ notices: UpdateNotice[]; apps: string[]; drafts: Record<string, NoticeDraft[]> }>('/api/notices');

export const addNotice = (app: string, words: NoticeWords) => call<{ notice: UpdateNotice }>('/api/notices', { method: 'POST', body: JSON.stringify({ app, ...words }) });

export const editNotice = (id: number, words: NoticeWords) => call<{ notice: UpdateNotice }>(`/api/notices/${id}`, { method: 'PUT', body: JSON.stringify(words) });

export const endNotice = (id: number) => call<{ notice: UpdateNotice }>(`/api/notices/${id}/end`, { method: 'POST', body: '{}' });

export const deleteNotice = (id: number) => call<{ ok: true }>(`/api/notices/${id}`, { method: 'DELETE', body: '{}' });

export const deleteFeedback = (id: number) => call<{ ok: true }>(`/api/feedback/${id}`, { method: 'DELETE', body: '{}' });

export const getErrors = () => call<{ groups: ErrorGroup[]; counts: ErrorCounts; deploys: Deploy[] }>('/api/errors');

export const getError = (id: number) => call<ErrorDetail>(`/api/errors/${id}`);

export const updateError = (id: number, change: { status?: Exclude<ErrorStatus, 'regressed'>; note?: string }) =>
  call<{ ok: true }>(`/api/errors/${id}`, { method: 'PATCH', body: JSON.stringify(change) });

export const ignoreLike = (id: number) => call<{ ok: true; groups: number }>(`/api/errors/${id}/ignore-like`, { method: 'POST', body: '{}' });

export const putErrorReports = (slug: string, on: boolean) => call<{ ok: true }>(`/api/errors/reports/${encodeURIComponent(slug)}`, { method: 'PUT', body: JSON.stringify({ on }) });

/** A renamed or retired app's row goes; the server checks it may (AppInfo.keep). */
export const forgetApp = (slug: string) => call<{ ok: true }>(`/api/apps/${encodeURIComponent(slug)}`, { method: 'DELETE', body: '{}' });

export const dropDraft = (id: string) => call<{ ok: true }>(`/api/drafts/${id}`, { method: 'DELETE', body: '{}' });
