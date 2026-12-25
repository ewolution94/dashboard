// Dashboard is behind Cloudflare Access, and a login ends while a page is open: every request is then
// answered with the way to the login page, which a fetch can't follow. Loading the page anew can, and an
// app on the home screen has no reload button to do it with. The page does it by itself while it only
// reads; with something unsaved in it (an arranged wall, a text being written, a change that was just
// refused) it says so and leaves the moment to the owner. Signing in in another tab does it too.

import { toast } from '../../vendor/ewo/elements/toaster.js';
import { t } from './i18n/index.svelte.ts';

const KEY = 'dashboard:signin';
const ONCE_EVERY = 60_000;
/** A request that takes longer has got lost (a laptop that slept): the next one asks anew. */
const PATIENCE = 20_000;

/** Thrown when the login has run out: the page has said so already. */
export class SignedOut extends Error {}

/** Whether something here isn't saved yet; the drafts answer for theirs (drafts.svelte.ts). */
export const unsaved: (() => boolean)[] = [];
const holding = () => document.querySelector('main form') !== null || document.activeElement?.localName === 'ewo-field' || unsaved.some((ask) => ask());

let refused = false;
let saidAt = -Infinity;

function signIn(write: boolean) {
  refused ||= write;
  if (!refused && !holding()) {
    try {
      // Not in circles, should the page itself come through and its data not.
      if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) > ONCE_EVERY) {
        sessionStorage.setItem(KEY, String(Date.now()));
        location.reload();
      }
      return;
    } catch {
      // Storage blocked: no telling a circle from a first time, so the page asks.
    }
  }
  if (!write && performance.now() - saidAt < ONCE_EVERY) return;
  saidAt = performance.now();
  toast(t(write ? 'signin.notSaved' : 'signin.over'), { tone: 'bad', duration: 12_000, action: { label: t('signin.go'), run: () => location.reload() } });
}

/** A fetch with a deadline that notices a login that has run out. */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(PATIENCE) });
  if (res.type !== 'opaqueredirect') {
    refused = false;
    return res;
  }
  signIn((init.method ?? 'GET') !== 'GET');
  throw new SignedOut('signed out');
}
