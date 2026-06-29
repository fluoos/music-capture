<script setup lang="ts">
/**
 * RecordPanel.vue — Tab audio recording controls
 *
 * Shown as primary CTA for DRM content, and as fallback when
 * no direct/MSE download is available.
 */
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import type { RecordingState } from '../../shared/types'

const props = defineProps<{
  tabId: number
  recording: RecordingState | undefined
  trackTitle: string
}>()

const emit = defineEmits<{
  updated: []
}>()

// ─── State ────────────────────────────────────────────────────────────────────

const starting = ref(false)
const stopping = ref(false)
const error = ref<string | null>(null)
const elapsedSec = ref(0)
let timer: ReturnType<typeof setInterval> | null = null

const isActive = computed(() => !!props.recording?.active)

// ─── Elapsed time ──────────────────────────────────────────────────────────────

function updateElapsed(): void {
  if (!props.recording?.startedAt) {
    elapsedSec.value = 0
    return
  }
  elapsedSec.value = Math.floor((Date.now() - props.recording.startedAt) / 1000)
}

function formatTime(s: number): string {
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${m}:${sec.toString().padStart(2, '0')}`
}

onMounted(() => {
  updateElapsed()
  timer = setInterval(() => updateElapsed(), 1000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

watch(() => props.recording?.startedAt, () => updateElapsed())

// ─── Actions ──────────────────────────────────────────────────────────────────

async function startRecord(): Promise<void> {
  if (starting.value) return
  starting.value = true
  error.value = null
  try {
    const result = (await chrome.runtime.sendMessage({
      type: 'START_AUTO_RECORD',
      tabId: props.tabId,
    })) as { success: boolean; error?: string } | null
    if (result?.success) {
      emit('updated')
    } else {
      error.value = result?.error ?? '启动录制失败'
    }
  } catch (e) {
    error.value = '启动录制失败：' + String(e)
  } finally {
    starting.value = false
  }
}

async function stopRecord(): Promise<void> {
  if (stopping.value) return
  stopping.value = true
  error.value = null
  try {
    await chrome.runtime.sendMessage({
      type: 'STOP_AUTO_RECORD',
      tabId: props.tabId,
    })
    emit('updated')
  } catch (e) {
    error.value = '停止录制失败：' + String(e)
  } finally {
    stopping.value = false
  }
}
</script>

<template>
  <div class="record-panel" :class="{ 'record-panel--active': isActive }">

    <!-- Header row: label + timer + segment count -->
    <div class="record-panel__header">
      <div class="record-panel__label">
        <span v-if="isActive" class="rec-dot" aria-hidden="true"></span>
        <span>{{ isActive ? '录制中' : '实时录制' }}</span>
        <span v-if="isActive" class="record-panel__time">{{ formatTime(elapsedSec) }}</span>
      </div>
      <span
        v-if="isActive && (recording?.segmentsDownloaded ?? 0) > 0"
        class="record-panel__segs"
      >
        已保存 {{ recording!.segmentsDownloaded }} 段
      </span>
    </div>

    <!-- Currently recording track -->
    <div v-if="isActive && recording?.currentTitle" class="record-panel__track">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/>
      </svg>
      <span class="record-panel__track-name">{{ recording!.currentTitle }}</span>
    </div>

    <!-- Idle description -->
    <p v-else-if="!isActive" class="record-panel__hint">
      换歌自动分段保存 · MP3 192 kbps · 保留原始播放音质
    </p>

    <!-- Error feedback -->
    <div v-if="error" class="record-panel__error">{{ error }}</div>

    <!-- Start button -->
    <button
      v-if="!isActive"
      class="record-btn record-btn--start"
      :disabled="starting"
      @click="startRecord"
    >
      <svg v-if="starting" class="icon spinning" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
      </svg>
      <svg v-else class="icon" viewBox="0 0 24 24" fill="currentColor">
        <circle cx="12" cy="12" r="7"/>
      </svg>
      {{ starting ? '正在启动...' : '开始自动录制此标签页' }}
    </button>

    <!-- Stop button -->
    <button
      v-else
      class="record-btn record-btn--stop"
      :disabled="stopping"
      @click="stopRecord"
    >
      <svg class="icon" viewBox="0 0 24 24" fill="currentColor">
        <rect x="6" y="6" width="12" height="12" rx="2"/>
      </svg>
      {{ stopping ? '正在停止...' : '停止录制' }}
    </button>

    <p class="record-panel__note">
      实时录制 · 一次仅限一个标签页
    </p>

  </div>
</template>

<style scoped>
.record-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface);
}

.record-panel--active {
  border-color: rgba(239, 68, 68, 0.35);
  background: rgba(239, 68, 68, 0.04);
}

/* ── Header ─────────────────────────────────────────────────────────────── */
.record-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.record-panel__label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
}

.record-panel__time {
  color: #f87171;
  font-family: monospace;
  font-size: 13px;
  letter-spacing: 0.5px;
}

.record-panel__segs {
  font-size: 11px;
  color: var(--text3);
  background: var(--surface2);
  padding: 1px 6px;
  border-radius: 10px;
}

/* ── Recording indicator ────────────────────────────────────────────────── */
.rec-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #ef4444;
  animation: rec-pulse 1.3s ease-in-out infinite;
}

@keyframes rec-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.8); }
}

/* ── Current track ──────────────────────────────────────────────────────── */
.record-panel__track {
  display: flex;
  align-items: center;
  gap: 7px;
  background: rgba(239, 68, 68, 0.08);
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: #f87171;
}

.record-panel__track .icon { width: 13px; height: 13px; flex-shrink: 0; }

.record-panel__track-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Idle hint ──────────────────────────────────────────────────────────── */
.record-panel__hint {
  margin: 0;
  font-size: 11px;
  color: var(--text3);
  line-height: 1.5;
}

/* ── Error ──────────────────────────────────────────────────────────────── */
.record-panel__error {
  font-size: 11px;
  color: var(--red);
  background: rgba(248,113,113,0.08);
  border: 1px solid rgba(248,113,113,0.20);
  padding: 6px 9px;
  border-radius: 6px;
  line-height: 1.4;
}

/* ── Buttons ────────────────────────────────────────────────────────────── */
.record-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 9px 16px;
  border-radius: var(--radius-sm);
  border: none;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s, transform 0.1s;
}

.record-btn:hover:not(:disabled) { opacity: 0.88; transform: translateY(-1px); }
.record-btn:active:not(:disabled) { transform: translateY(0); }
.record-btn:disabled { opacity: 0.5; cursor: default; }

.record-btn--start {
  background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
  color: #fff;
}

.record-btn--stop {
  background: var(--surface2);
  color: var(--text);
  border: 1px solid rgba(239, 68, 68, 0.3);
}

.icon { width: 14px; height: 14px; }

/* ── Footer note ────────────────────────────────────────────────────────── */
.record-panel__note {
  margin: 0;
  font-size: 10px;
  color: var(--text3);
  text-align: center;
}
</style>
