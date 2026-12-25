<!-- An app's icon (public/apps, copied from Atrium's by `npm run icons`), or its first letter. -->
<script lang="ts">
  let { slug, name, size = '' }: { slug: string; name: string; size?: '' | 'sm' | 'big' } = $props();
  /** The app whose icon isn't there: the same place may show another one next. */
  let broken = $state('');
</script>

{#if broken === slug}
  <span class="ic lt {size}" aria-hidden="true">{name.slice(0, 1)}</span>
{:else}
  <img class="ic {size}" src="/apps/{slug}.svg" alt="" decoding="async" onerror={() => (broken = slug)} />
{/if}
