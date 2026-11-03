<!-- Where a value comes from, in a word: set here, the app's own, the family's, built-in, fixed. -->
<script lang="ts">
  import type { Source } from '../../vendor/ewo/elements/config-core.js';
  import { t } from '../lib/i18n/index.svelte.ts';

  let { source }: { source: Source | undefined } = $props();
  const KEYS = { app: 'source.app', own: 'source.own', family: 'source.family', 'built-in': 'source.builtIn', fixed: 'source.fixed' } as const;
</script>

{#if source}
  <ewo-badge size="sm" variant={source === 'app' ? 'soft' : 'plain'} nodot>{t(KEYS[source])}</ewo-badge>
{/if}
