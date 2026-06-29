<script setup lang="ts">
import type { AudioCandidate } from '../../shared/types'

defineProps<{
  candidate: AudioCandidate
  loading: boolean
  isMse?: boolean
  /** 'convert' = transcode to MP3 button (green gradient, different label) */
  variant?: 'convert'
}>()

defineEmits<{
  download: []
}>()
</script>

<template>
  <button
    class="dl-btn"
    :class="{
      'dl-btn--loading': loading,
      'dl-btn--mse': isMse && variant !== 'convert',
      'dl-btn--convert': variant === 'convert',
    }"
    :disabled="loading"
    @click="$emit('download')"
  >
    <span v-if="loading" class="dl-btn__inner">
      <svg class="icon spinning" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83"
        />
      </svg>
      <span>{{ variant === 'convert' ? '转换中...' : '下载中...' }}</span>
    </span>
    <span v-else-if="variant === 'convert'" class="dl-btn__inner">
      <!-- Sync/convert icon -->
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
      </svg>
      <span>
        转为 MP3
        <em>320k</em>
      </span>
    </span>
    <span v-else class="dl-btn__inner">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2.5"
          d="M12 3v13m0 0-4-4m4 4 4-4M4 20h16"
        />
      </svg>
      <span>
        下载
        <em>{{ candidate.ext.toUpperCase() }}</em>
        <span v-if="isMse" class="dl-btn__tag">MSE 重组</span>
      </span>
    </span>
  </button>
</template>

<style scoped>
.dl-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 11px 18px;
  border: none;
  border-radius: var(--radius-sm);
  background: linear-gradient(135deg, var(--accent) 0%, var(--accent-dark) 100%);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s, transform 0.1s;
  position: relative;
  overflow: hidden;
}

.dl-btn::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 60%);
  pointer-events: none;
}

.dl-btn:hover:not(:disabled) {
  opacity: 0.92;
  transform: translateY(-1px);
}

.dl-btn:active:not(:disabled) {
  transform: translateY(0);
}

.dl-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.dl-btn--mse {
  background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%);
}

/* Convert variant — teal/green to signal a transform operation */
.dl-btn--convert {
  background: linear-gradient(135deg, #0d9488 0%, #0f766e 100%);
  font-size: 13px;
  padding: 9px 16px;
}

.dl-btn__inner {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dl-btn__inner em {
  font-style: normal;
  background: rgba(255,255,255,0.2);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.dl-btn__tag {
  font-size: 10px;
  font-weight: 400;
  opacity: 0.8;
  margin-left: 2px;
}
</style>
