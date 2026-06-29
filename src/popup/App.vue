<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import type { TabCaptureState, AudioCandidate } from '../shared/types'
import TrackCard from './components/TrackCard.vue'
import DownloadButton from './components/DownloadButton.vue'
import EmptyState from './components/EmptyState.vue'
import RecordPanel from './components/RecordPanel.vue'

// ─── State ────────────────────────────────────────────────────────────────────

const state = ref<TabCaptureState | null>(null)
const loading = ref(true)
const downloading = ref(false)
const converting = ref(false)
const lyricsLoading = ref(false)
const downloadSuccess = ref(false)
const downloadSuccessName = ref('')
const downloadError = ref<string | null>(null)
const showCandidates = ref(false)

// ─── Computed ─────────────────────────────────────────────────────────────────

const hasTrack = computed(() => !!state.value?.track?.title)
const isDrm = computed(() => state.value?.isDrm ?? false)
const isRecording = computed(() => state.value?.recording?.active ?? false)

/** Quality rank for choosing the best candidate automatically */
const qualityRank: Record<string, number> = { flac: 5, wav: 4, m4a: 3, mp3: 2, ogg: 1 }

/** Best non-streaming (direct URL) candidate */
const bestDirect = computed((): AudioCandidate | null => {
  const direct = (state.value?.candidates ?? []).filter((c) => !c.isStreaming)
  if (!direct.length) return null
  return [...direct].sort((a, b) => (qualityRank[b.ext] ?? 0) - (qualityRank[a.ext] ?? 0))[0]
})

/** Best MSE candidate (hasChunks) */
const bestMse = computed((): AudioCandidate | null => {
  return (state.value?.candidates ?? []).find((c) => c.isStreaming && c.hasChunks) ?? null
})

const hasDirect = computed(() => !!bestDirect.value)
const hasMse = computed(() => !!bestMse.value)
const hasAnything = computed(() => hasDirect.value || hasMse.value)

/** True when best direct candidate is already MP3 (no conversion needed) */
const directIsAlreadyMp3 = computed(() => bestDirect.value?.ext === 'mp3')

/** True when lyrics have been captured for the current track */
const hasLyrics = computed(() => state.value?.hasLyrics ?? false)
/** True when the captured lyrics include a translation */
const lyricsHasTranslation = computed(() => state.value?.lyricsHasTranslation ?? false)

const directCandidates = computed(() =>
  (state.value?.candidates ?? []).filter((c) => !c.isStreaming),
)

// ─── Actions ──────────────────────────────────────────────────────────────────

async function fetchState(): Promise<void> {
  loading.value = true
  downloadError.value = null
  try {
    const result = await chrome.runtime.sendMessage({ type: 'GET_STATE' })
    state.value = (result as TabCaptureState) ?? null
  } catch {
    state.value = null
  } finally {
    loading.value = false
  }
}

async function downloadDirect(candidate?: AudioCandidate): Promise<void> {
  const c = candidate ?? bestDirect.value
  if (!c || !state.value?.track) return
  await doDownload(() =>
    chrome.runtime.sendMessage({
      type: 'DOWNLOAD_URL',
      candidateUrl: c.url,
      candidateExt: c.ext,
      candidateMime: c.mime,
      track: state.value!.track!,
    }),
  )
}

async function downloadMse(): Promise<void> {
  if (!state.value?.track) return
  // Use the tabId stored in the capture state (set by background's GET_STATE)
  const tabId = state.value.tabId
  if (!tabId) {
    downloadError.value = '无法获取当前标签页'
    return
  }
  await doDownload(() =>
    chrome.runtime.sendMessage({
      type: 'DOWNLOAD_MSE',
      tabId,
      track: state.value!.track!,
    }),
  )
}

async function convertToMp3(source: 'direct' | 'mse'): Promise<void> {
  if (!state.value?.track) return
  const tabId = state.value.tabId
  if (!tabId) { downloadError.value = '无法获取当前标签页'; return }

  await doConvert(() =>
    chrome.runtime.sendMessage({
      type: 'CONVERT_TO_MP3',
      tabId,
      sourceUrl: source === 'direct' ? bestDirect.value?.url : undefined,
      fromMse: source === 'mse' ? true : undefined,
      track: state.value!.track!,
    }),
  )
}

async function doDownload(action: () => Promise<unknown>): Promise<void> {
  if (downloading.value) return
  downloading.value = true
  downloadError.value = null
  downloadSuccess.value = false
  try {
    const result = (await action()) as { success: boolean; filename?: string; error?: string } | null
    if (result?.success) {
      downloadSuccessName.value = result.filename ?? ''
      downloadSuccess.value = true
      setTimeout(() => { downloadSuccess.value = false }, 4000)
    } else {
      downloadError.value = result?.error ?? '下载失败，请重试'
    }
  } catch (e) {
    downloadError.value = '下载失败：' + String(e)
  } finally {
    downloading.value = false
  }
}

async function doConvert(action: () => Promise<unknown>): Promise<void> {
  if (converting.value) return
  converting.value = true
  downloadError.value = null
  downloadSuccess.value = false
  try {
    const result = (await action()) as { success: boolean; filename?: string; error?: string } | null
    if (result?.success) {
      downloadSuccessName.value = result.filename ?? ''
      downloadSuccess.value = true
      setTimeout(() => { downloadSuccess.value = false }, 4000)
    } else {
      downloadError.value = result?.error ?? '转码失败，建议直接下载原格式'
    }
  } catch (e) {
    downloadError.value = '转码失败：' + String(e)
  } finally {
    converting.value = false
  }
}

async function downloadLyrics(): Promise<void> {
  if (!state.value?.track) return
  const tabId = state.value.tabId
  if (!tabId) { downloadError.value = '无法获取当前标签页'; return }

  if (lyricsLoading.value) return
  lyricsLoading.value = true
  downloadError.value = null
  downloadSuccess.value = false
  try {
    const result = (await chrome.runtime.sendMessage({
      type: 'DOWNLOAD_LYRICS',
      tabId,
      track: state.value.track,
    })) as { success: boolean; filename?: string; error?: string } | null
    if (result?.success) {
      downloadSuccessName.value = result.filename ?? ''
      downloadSuccess.value = true
      setTimeout(() => { downloadSuccess.value = false }, 4000)
    } else {
      downloadError.value = result?.error ?? '歌词下载失败，请重试'
    }
  } catch (e) {
    downloadError.value = '歌词下载失败：' + String(e)
  } finally {
    lyricsLoading.value = false
  }
}

function shortenUrl(url: string): string {
  if (url.startsWith('mse://')) return 'MSE 分片流（内存中）'
  try {
    const u = new URL(url)
    const path = u.pathname.slice(-40)
    return u.hostname + (path.length < u.pathname.length ? '…' : '') + path
  } catch {
    return url.slice(0, 50) + (url.length > 50 ? '…' : '')
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

onMounted(() => fetchState())
</script>

<template>
  <div class="popup">
    <!-- ── Header ──────────────────────────────────────────────────────────── -->
    <header class="header">
      <div class="header__logo">
        <span class="header__note">♫</span>
        <span class="header__name">音乐捕获</span>
      </div>
      <button
        class="header__refresh"
        :disabled="loading"
        :title="loading ? '加载中...' : '刷新状态'"
        @click="fetchState"
      >
        <svg
          class="icon"
          :class="{ spinning: loading }"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
      </button>
    </header>

    <!-- ── Body ───────────────────────────────────────────────────────────── -->
    <main class="body">

      <!-- Loading skeleton -->
      <div v-if="loading" class="loading">
        <div class="spinner"></div>
        <span>正在读取...</span>
      </div>

      <!-- No track detected -->
      <EmptyState v-else-if="!hasTrack" />

      <!-- Track detected -->
      <template v-else>
        <TrackCard :track="state!.track!" />

        <!-- ── Status alerts ──────────────────────────────────────────────── -->

        <!-- DRM protected — RecordPanel is the primary CTA -->
        <template v-if="isDrm">
          <div class="alert alert--drm">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
            </svg>
            <span>DRM 保护 · 无法直接下载 · 可用实时录制保存</span>
          </div>
          <RecordPanel
            :tabId="state!.tabId"
            :recording="state!.recording"
            :trackTitle="state!.track!.title"
            @updated="fetchState"
          />
        </template>

        <!-- Non-DRM: download buttons + optional recording -->
        <template v-else>
          <!-- No audio captured yet -->
          <div v-if="!hasAnything" class="alert alert--info">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <circle cx="12" cy="12" r="10" stroke-width="2"/>
              <path stroke-linecap="round" stroke-width="2" d="M12 8v4m0 4h.01"/>
            </svg>
            <span>正在等待音频加载... 请确认音乐正在播放</span>
          </div>

          <!-- MSE capture hint -->
          <div v-else-if="hasMse && !hasDirect" class="alert alert--info">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                d="M9 3H5a2 2 0 00-2 2v4m6-6h10a2 2 0 012 2v4M9 3v18m0 0h10a2 2 0 002-2V9M9 21H5a2 2 0 01-2-2V9m0 0h18"/>
            </svg>
            <span>已捕获 MSE 分片流（播放时自动收集），支持重组下载</span>
          </div>

          <!-- Download buttons -->
          <div class="actions">
            <DownloadButton
              v-if="hasDirect"
              :candidate="bestDirect!"
              :loading="downloading"
              @download="downloadDirect()"
            />
            <!-- Convert direct → MP3 (only shown when source is not already MP3) -->
            <DownloadButton
              v-if="hasDirect && !directIsAlreadyMp3"
              :candidate="bestDirect!"
              :loading="converting"
              variant="convert"
              @download="convertToMp3('direct')"
            />

            <DownloadButton
              v-if="hasMse"
              :candidate="bestMse!"
              :loading="downloading"
              :is-mse="true"
              @download="downloadMse()"
            />
            <!-- Convert MSE → MP3 (MSE result is always m4a/webm, never mp3) -->
            <DownloadButton
              v-if="hasMse"
              :candidate="bestMse!"
              :loading="converting"
              :is-mse="true"
              variant="convert"
              @download="convertToMp3('mse')"
            />
          </div>

          <!-- Convert hint -->
          <p v-if="hasAnything && (hasMse || !directIsAlreadyMp3)" class="convert-hint">
            转为 MP3 需解码重编码 · 320 kbps · 有损 · 处理需数秒
          </p>

          <!-- Recording panel as universal fallback / alternative -->
          <details class="record-details" :open="isRecording">
            <summary class="record-details__summary">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z"/>
              </svg>
              {{ isRecording ? '● 正在录制...' : '实时录制（备选）' }}
            </summary>
            <div class="record-details__body">
              <RecordPanel
                :tabId="state!.tabId"
                :recording="state!.recording"
                :trackTitle="state!.track!.title"
                @updated="fetchState"
              />
            </div>
          </details>
        </template>

        <!-- ── Lyrics section (visible for all tracks, DRM or not) ──────── -->
        <div v-if="hasTrack" class="lyrics-section">
          <div class="lyrics-section__header">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/>
            </svg>
            <span class="lyrics-section__title">歌词</span>
            <span v-if="lyricsHasTranslation" class="lyrics-section__badge">双语</span>
          </div>

          <!-- Always show the download button; failure surfaces in the error alert below -->
          <button
            class="lyrics-btn"
            :disabled="lyricsLoading"
            @click="downloadLyrics"
          >
            <span v-if="lyricsLoading" class="lyrics-btn__inner">
              <svg class="icon spinning" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
                  d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83"/>
              </svg>
              <span>下载中...</span>
            </span>
            <span v-else class="lyrics-btn__inner">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"
                  d="M12 3v13m0 0-4-4m4 4 4-4M4 20h16"/>
              </svg>
              <span>下载歌词 <em>.lrc</em></span>
            </span>
          </button>
          <p class="lyrics-hint">首次播放后自动捕获 · 无歌词曲目将提示失败</p>
        </div>

        <!-- ── Download success / error ──────────────────────────────────── -->

        <!-- Download success -->
        <div v-if="downloadSuccess" class="alert alert--success">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/>
          </svg>
          <span>
            下载已开始！
            <span v-if="downloadSuccessName" class="alert__filename">{{ downloadSuccessName }}</span>
          </span>
        </div>

        <!-- Download error -->
        <div v-if="downloadError" class="alert alert--error">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
          </svg>
          <span>{{ downloadError }}</span>
        </div>

        <!-- ── Candidate list ─────────────────────────────────────────────── -->
        <div v-if="directCandidates.length > 1" class="candidates">
          <button class="candidates__toggle" @click="showCandidates = !showCandidates">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" :style="{ transform: showCandidates ? 'rotate(180deg)' : '' }">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
            </svg>
            全部候选链接 ({{ directCandidates.length }})
          </button>

          <transition name="slide">
            <ul v-if="showCandidates" class="candidates__list">
              <li
                v-for="c in directCandidates"
                :key="c.url"
                class="candidates__item"
              >
                <span class="candidates__ext">{{ c.ext.toUpperCase() }}</span>
                <span class="candidates__url" :title="c.url">{{ shortenUrl(c.url) }}</span>
                <button
                  class="candidates__dl"
                  :disabled="downloading"
                  @click="downloadDirect(c)"
                  title="下载此链接"
                >
                  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"
                      d="M12 3v13m0 0-3-3m3 3 3-3M4 20h16"/>
                  </svg>
                </button>
              </li>
            </ul>
          </transition>
        </div>
      </template>
    </main>

    <!-- ── Footer ─────────────────────────────────────────────────────────── -->
    <footer class="footer">
      <span v-if="state?.track?.platform" class="footer__platform">
        {{ state.track.platform }}
      </span>
      <span class="footer__stats" v-if="(state?.candidates?.length ?? 0) > 0">
        已捕获 {{ state!.candidates.length }} 个音频源
      </span>
      <span v-else class="footer__idle">准备就绪</span>
    </footer>
  </div>
</template>

<style scoped>
/* ── Layout ───────────────────────────────────────────────────────────────── */
.popup {
  display: flex;
  flex-direction: column;
  min-height: 240px;
}

/* ── Header ──────────────────────────────────────────────────────────────── */
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  z-index: 10;
}

.header__logo {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header__note {
  font-size: 20px;
  background: linear-gradient(135deg, var(--accent), #a78bfa);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
  line-height: 1;
}

.header__name {
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
  letter-spacing: 0.3px;
}

.header__refresh {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text2);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}

.header__refresh:hover:not(:disabled) {
  background: var(--surface2);
  color: var(--text);
}

.header__refresh:disabled { opacity: 0.5; cursor: default; }

/* ── Body ────────────────────────────────────────────────────────────────── */
.body {
  flex: 1;
  padding: 12px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* ── Loading ─────────────────────────────────────────────────────────────── */
.loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 40px 0;
  color: var(--text2);
}

.spinner {
  width: 20px;
  height: 20px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

/* ── Alerts ──────────────────────────────────────────────────────────────── */
.alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  line-height: 1.5;
}

.alert--info {
  background: rgba(99,102,241,0.12);
  color: #a5b4fc;
  border: 1px solid rgba(99,102,241,0.25);
}

.alert--success {
  background: rgba(74,222,128,0.10);
  color: var(--green);
  border: 1px solid rgba(74,222,128,0.20);
}

.alert--error {
  background: rgba(248,113,113,0.10);
  color: var(--red);
  border: 1px solid rgba(248,113,113,0.20);
}

/* DRM badge — compact warning, less alarming than full error */
.alert--drm {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  background: rgba(239,68,68,0.07);
  color: #fca5a5;
  border: 1px solid rgba(239,68,68,0.20);
}

.alert--drm .icon { width: 13px; height: 13px; flex-shrink: 0; }

.alert__filename {
  display: block;
  margin-top: 2px;
  opacity: 0.7;
  word-break: break-all;
}

/* ── Actions ─────────────────────────────────────────────────────────────── */
.actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Convert hint text */
.convert-hint {
  margin: -2px 0 0;
  font-size: 10px;
  color: var(--text3);
  line-height: 1.4;
  text-align: center;
}

/* ── Candidates ──────────────────────────────────────────────────────────── */
.candidates {
  background: var(--surface);
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  overflow: hidden;
}

.candidates__toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 8px 12px;
  background: transparent;
  border: none;
  color: var(--text2);
  font-size: 12px;
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}

.candidates__toggle .icon {
  transition: transform 0.2s;
}

.candidates__toggle:hover { color: var(--text); background: var(--surface2); }

.candidates__list {
  list-style: none;
  border-top: 1px solid var(--border);
  max-height: 180px;
  overflow-y: auto;
}

.candidates__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
}

.candidates__item:last-child { border-bottom: none; }

.candidates__ext {
  flex-shrink: 0;
  background: var(--accent-glow);
  color: var(--accent);
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 700;
  font-size: 10px;
}

.candidates__url {
  flex: 1;
  color: var(--text2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: monospace;
  font-size: 10px;
}

.candidates__dl {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--accent);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s;
}

.candidates__dl:hover:not(:disabled) { background: var(--accent-glow); }
.candidates__dl:disabled { opacity: 0.4; cursor: default; }
.candidates__dl .icon { width: 12px; height: 12px; }

/* ── Footer ──────────────────────────────────────────────────────────────── */
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 14px;
  background: var(--surface);
  border-top: 1px solid var(--border);
  font-size: 11px;
  color: var(--text3);
}

.footer__platform {
  background: var(--accent-glow);
  color: var(--accent);
  padding: 2px 8px;
  border-radius: 20px;
  font-weight: 500;
}

/* ── Record details (collapsible) ────────────────────────────────────────── */
.record-details {
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface);
  overflow: hidden;
}

.record-details__summary {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text2);
  cursor: pointer;
  list-style: none;
  user-select: none;
  transition: color 0.15s, background 0.15s;
}

.record-details__summary::-webkit-details-marker { display: none; }
.record-details__summary::marker { display: none; }

.record-details[open] .record-details__summary { color: var(--text); }
.record-details__summary:hover { background: var(--surface2); color: var(--text); }

.record-details__body {
  border-top: 1px solid var(--border);
  padding: 8px;
}

/* ── Lyrics section ──────────────────────────────────────────────────────── */
.lyrics-section {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lyrics-section__header {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text2);
}

.lyrics-section__title {
  font-weight: 600;
  color: var(--text);
}

.lyrics-section__badge {
  font-size: 10px;
  background: var(--accent-glow);
  color: var(--accent);
  border-radius: 4px;
  padding: 1px 5px;
  font-weight: 600;
  letter-spacing: 0.3px;
}

.lyrics-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  padding: 9px 14px;
  border: 1px solid rgba(99, 102, 241, 0.35);
  border-radius: var(--radius-sm);
  background: rgba(99, 102, 241, 0.08);
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, transform 0.1s;
}

.lyrics-btn:hover:not(:disabled) {
  background: rgba(99, 102, 241, 0.15);
  border-color: rgba(99, 102, 241, 0.55);
  transform: translateY(-1px);
}

.lyrics-btn:active:not(:disabled) { transform: translateY(0); }

.lyrics-btn:disabled { opacity: 0.5; cursor: default; }

.lyrics-btn__inner {
  display: flex;
  align-items: center;
  gap: 7px;
}

.lyrics-btn__inner em {
  font-style: normal;
  background: rgba(99, 102, 241, 0.2);
  border-radius: 4px;
  padding: 1px 5px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.lyrics-hint {
  font-size: 10px;
  color: var(--text3);
  margin: 0;
  text-align: center;
  line-height: 1.4;
}
</style>
