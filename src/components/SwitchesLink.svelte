<!--
  The way from a page to the switches behind it (Feedback → the button per app, Errors → reports per
  app): a bordered button with a switch icon, the place's name, how many are on, and a chevron, so it
  reads as somewhere to go. A borderless line like "Reports on in 1 of 23 apps" read as a status and
  nobody found it (the user, 2026-12-07; learnings/ui-preferences.md).
-->
<script lang="ts">
  import { router } from '../lib/router.svelte.ts';

  let { href, label, count }: { href: string; label: string; count: string } = $props();
</script>

<ewo-button class="sw" {href} onclick={router.to(href)}>
  <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="4.5" width="13" height="7" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.4" /><circle cx="11" cy="8" r="2" fill="currentColor" /></svg>
  <span>{label}</span>
  <span class="n">{count}</span>
  <svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
</ewo-button>

<style>
  .sw {
    flex: none;
  }
  .n {
    font-family: var(--ewo-mono);
    font-weight: 400;
    color: var(--ewo-fg-2);
  }
  .chev {
    margin-right: -3px;
    color: var(--ewo-fg-3);
  }
</style>
