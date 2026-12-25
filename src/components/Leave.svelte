<!-- The question before a half-written text is lost (lib/leave.svelte.ts). -->
<script lang="ts">
  import { leave } from '../lib/leave.svelte.ts';
  import { t } from '../lib/i18n/index.svelte.ts';
</script>

<ewo-sheet class="leave" open={!!leave.asking} label={t('leave.heading')} oncancel={() => leave.answer(false)}>
  <span slot="heading">{t('leave.heading')}</span>
  <p>{t('leave.body')}</p>
  <div class="acts">
    <ewo-button variant="primary" onclick={() => leave.answer(false)}>{t('leave.stay')}</ewo-button>
    <ewo-button onclick={() => leave.answer(true)}>{t('leave.go')}</ewo-button>
  </div>
</ewo-sheet>

<style>
  p {
    max-width: 48ch;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 16px;
  }
</style>
