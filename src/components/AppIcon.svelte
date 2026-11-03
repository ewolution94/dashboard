<!-- An app's icon (public/apps, copied from Atrium's by `npm run icons`), or its first letter. -->
<script lang="ts">
  let { slug, name, size = '' }: { slug: string; name: string; size?: '' | 'sm' | 'big' } = $props();
  let broken = $state(false);
</script>

{#if broken}
  <span class="ic lt {size}" aria-hidden="true">{name.slice(0, 1)}</span>
{:else}
  <img class="ic {size}" src="/apps/{slug}.svg" alt="" decoding="async" onerror={() => (broken = true)} />
{/if}
