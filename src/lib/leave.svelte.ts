// What's half written in a form is asked about before it goes: the way out waits for an answer
// (components/Leave.svelte asks). A wall being arranged keeps its draft between pages and needs none
// of this (drafts.svelte.ts).

import { unsaved } from './session.ts';

class Leave {
  /** The way out that waits for an answer; null while nothing is asked. */
  asking = $state.raw<(() => void) | null>(null);
  #holds = new Set<() => boolean>();

  constructor() {
    if (typeof window === 'undefined') return;
    unsaved.push(this.holding);
    addEventListener('beforeunload', (event) => {
      if (this.holding()) event.preventDefault();
    });
  }

  holding = () => [...this.#holds].some((unfinished) => unfinished());

  /** While `unfinished` says yes, leaving asks first. Gives back how to let go, for $effect. */
  hold(unfinished: () => boolean) {
    this.#holds.add(unfinished);
    return () => void this.#holds.delete(unfinished);
  }

  /** Goes at once, or once the owner says so. */
  try(go: () => void) {
    if (this.holding()) this.asking = go;
    else go();
  }

  answer(yes: boolean) {
    const go = this.asking;
    this.asking = null;
    if (yes) go?.();
  }
}

export const leave = new Leave();
