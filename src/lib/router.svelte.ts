// The page's addresses: one document, every path drawn here (the server sends index.html for every
// path without an extension).
//
//   /                      Overview
//   /family                the family's defaults and who gets what
//   /history               every change
//   /feedback              what the apps' visitors sent: bugs and ideas, to triage
//   /feedback/button       where the feedback button shows: a switch per app
//   /errors                the apps' script errors, grouped, beside their deploys
//   /errors/reports        which apps send their errors: a switch per app
//   /whats-new             What's new's notes: hide one, or reword it there
//   /apps/<slug>           one app's settings
//   /apps/<slug>/<page>    one of its layout pages (Atrium's wall, the landing's pins, …)

import { leave } from './leave.svelte.ts';

export type Route =
  | { name: 'overview' }
  | { name: 'family' }
  | { name: 'history' }
  | { name: 'feedback' }
  | { name: 'feedbackButton' }
  | { name: 'errors' }
  | { name: 'errorReports' }
  | { name: 'whatsNew' }
  | { name: 'app'; slug: string }
  | { name: 'page'; slug: string; page: string }
  | { name: 'missing' };

function parse(pathname: string): Route {
  let parts: string[];
  try {
    parts = pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  } catch {
    return { name: 'missing' }; // a mangled address: /apps/%E0%A4
  }
  if (!parts.length) return { name: 'overview' };
  if (parts.length === 1 && parts[0] === 'family') return { name: 'family' };
  if (parts.length === 1 && parts[0] === 'history') return { name: 'history' };
  if (parts.length === 1 && parts[0] === 'feedback') return { name: 'feedback' };
  if (parts.length === 2 && parts[0] === 'feedback' && parts[1] === 'button') return { name: 'feedbackButton' };
  if (parts.length === 1 && parts[0] === 'errors') return { name: 'errors' };
  if (parts.length === 2 && parts[0] === 'errors' && parts[1] === 'reports') return { name: 'errorReports' };
  if (parts.length === 1 && parts[0] === 'whats-new') return { name: 'whatsNew' };
  if (parts[0] === 'apps' && parts.length === 2) return { name: 'app', slug: parts[1] };
  if (parts[0] === 'apps' && parts.length === 3) return { name: 'page', slug: parts[1], page: parts[2] };
  return { name: 'missing' };
}

export function pathOf(route: Route): string {
  switch (route.name) {
    case 'overview':
      return '/';
    case 'family':
    case 'history':
    case 'feedback':
    case 'errors':
      return `/${route.name}`;
    case 'feedbackButton':
      return '/feedback/button';
    case 'errorReports':
      return '/errors/reports';
    case 'whatsNew':
      return '/whats-new';
    case 'app':
      return `/apps/${route.slug}`;
    case 'page':
      return `/apps/${route.slug}/${route.page}`;
    default:
      return '/';
  }
}

const depthOf = (state: unknown) => Number((state as { depth?: number } | null)?.depth) || 0;

class Router {
  route = $state<Route>(parse(location.pathname));
  /** How many steps into the page the visitor went, kept with each address: Back goes back only within Dashboard. */
  #depth = depthOf(history.state);
  /** history.back() takes a moment; a second press in it would go back twice. */
  #leaving = 0;
  /** The popstate our own way back to a held page causes: nothing to draw. */
  #returning = false;
  /** The owner said yes to leaving; the step on its way isn't asked about again. */
  #sure = false;

  constructor() {
    addEventListener('popstate', (event) => {
      const depth = depthOf(event.state);
      const steps = depth - this.#depth;
      this.#leaving = 0;
      if (this.#returning) {
        this.#returning = false;
        return;
      }
      if (steps && !this.#sure && leave.holding()) {
        // The browser has gone already: back to the page with the text, and there again on a yes.
        this.#returning = true;
        history.go(-steps);
        leave.try(() => {
          this.#sure = true;
          history.go(steps);
        });
        return;
      }
      this.#sure = false;
      this.#depth = depth;
      this.route = parse(location.pathname);
    });
  }

  go(path: string) {
    if (path === location.pathname) return;
    leave.try(() => this.#to(path));
  }

  #to(path: string) {
    this.#depth += 1;
    history.pushState({ depth: this.#depth }, '', path);
    this.route = parse(path);
    scrollTo({ top: 0 });
  }

  back(fallback = '/') {
    if (Date.now() - this.#leaving < 1000) return;
    if (this.#depth > 0) {
      this.#leaving = Date.now();
      history.back();
    } else this.go(fallback);
  }

  /** For <a href> inside the page: a plain click stays in the page, a modified one opens a tab. */
  follow = (event: MouseEvent) => {
    const a = (event.currentTarget as HTMLElement).closest('a');
    if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (a.target || a.origin !== location.origin) return;
    event.preventDefault();
    this.go(a.pathname);
  };

  /** The same for Folio's ewo-button with an href, whose <a> sits in its shadow root. */
  to = (path: string) => (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.go(path);
  };
}

export const router = new Router();
