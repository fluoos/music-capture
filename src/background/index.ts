/**
 * background/index.ts  —  Manifest V3 service worker
 *
 * Responsibilities:
 *  1. webRequest: intercept network requests to detect audio stream URLs
 *  2. Maintain per-tab capture state (track info, candidates, DRM flag)
 *  3. Update action badge & title to show current track / recording status
 *  4. Handle messages from popup and content scripts
 *  5. Manage tab-capture / offscreen recording lifecycle (auto-record mode)
 *  6. Persist state in session storage to survive SW sleep cycles
 */

import type {
  TabCaptureState,
  AudioCandidate,
  TrackInfo,
  ExtensionMessage,
  MsgChunksData,
  MsgLyricsData,
} from '../shared/types'
import { buildFilename, inferExt, uint8ToBase64 } from '../shared/filename'
import { getAdapter } from '../shared/platforms'
import { buildBilingualLrc } from '../shared/lyrics'

// ─── State ────────────────────────────────────────────────────────────────────

const tabStates = new Map<number, TabCaptureState>()
const MAX_CANDIDATES = 30
const AUDIO_EXT_RE = /\.(mp3|m4a|flac|ogg|wav|aac|webm|opus)(\?|#|$)/i
const AUDIO_MIME_RE = /^audio\//i

/** Track which tab is currently being recorded (only one at a time) */
let recordingTabId: number | null = null

/** Pending MP3 convert requests: requestId → popup sendResponse callback */
const pendingConverts = new Map<number, (result: unknown) => void>()
let convertReqId = 0

// ─── State helpers ────────────────────────────────────────────────────────────

function getOrCreate(tabId: number): TabCaptureState {
  if (!tabStates.has(tabId)) {
    tabStates.set(tabId, { tabId, isDrm: false, candidates: [], updatedAt: Date.now() })
  }
  return tabStates.get(tabId)!
}

function updateBadge(tabId: number): void {
  const state = tabStates.get(tabId)
  if (!state) return

  const isRecording = state.recording?.active

  if (isRecording) {
    chrome.action.setTitle({ tabId, title: `● 录制中: ${state.recording!.currentTitle}\n音乐捕获插件` })
    chrome.action.setBadgeText({ tabId, text: 'REC' })
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#ef4444' })
    return
  }

  const hasAudio = state.candidates.some((c) => !c.isStreaming)
  const hasMse = state.candidates.some((c) => c.hasChunks)
  const hasDrm = state.isDrm

  if (state.track?.title) {
    const label = `${state.track.title}${state.track.artist ? '\n' + state.track.artist : ''}`
    chrome.action.setTitle({ tabId, title: `${label}\n\n音乐捕获插件` })
    chrome.action.setBadgeText({ tabId, text: '♪' })
    const color = hasDrm ? '#ef4444' : hasAudio || hasMse ? '#6366f1' : '#94a3b8'
    chrome.action.setBadgeBackgroundColor({ tabId, color })
  } else {
    chrome.action.setTitle({ tabId, title: '音乐捕获插件' })
    chrome.action.setBadgeText({ tabId, text: '' })
  }
}

async function persist(tabId: number): Promise<void> {
  const state = tabStates.get(tabId)
  if (!state) return
  try {
    await chrome.storage.session.set({ [`tab_${tabId}`]: state })
  } catch {
    /* session storage not always available */
  }
}

async function loadPersisted(): Promise<void> {
  try {
    const all = await chrome.storage.session.get(null)
    for (const [key, value] of Object.entries(all)) {
      if (key.startsWith('tab_') && value) {
        const s = value as TabCaptureState
        // Clear stale recording state from before SW restart
        if (s.recording?.active) s.recording = undefined
        tabStates.set(s.tabId, s)
      }
    }
  } catch {
    /* ignore */
  }
}

function mergeTrack(existing: TrackInfo | undefined, incoming: TrackInfo): TrackInfo {
  if (!existing) return incoming
  return {
    title: incoming.title || existing.title,
    artist: incoming.artist || existing.artist,
    album: incoming.album ?? existing.album,
    artwork: incoming.artwork ?? existing.artwork,
    platform: incoming.platform || existing.platform,
    pageUrl: incoming.pageUrl || existing.pageUrl,
    capturedAt: incoming.capturedAt,
  }
}

// ─── Offscreen document helpers ───────────────────────────────────────────────

const OFFSCREEN_URL = 'src/offscreen/offscreen.html'

async function ensureOffscreen(): Promise<void> {
  try {
    if (await chrome.offscreen.hasDocument()) return
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL(OFFSCREEN_URL),
      // @ts-expect-error Reason enum may differ in type versions
      reasons: ['USER_MEDIA'],
      justification: 'Record tab audio for music capture',
    })
  } catch (e) {
    const msg = String(e)
    // Ignore "already exists" error (from when hasDocument is unavailable)
    if (!msg.includes('already') && !msg.includes('exist')) {
      throw e
    }
  }
}

async function closeOffscreen(): Promise<void> {
  try {
    // Only close if no other recording is active
    if (recordingTabId == null) {
      await chrome.offscreen.closeDocument()
    }
  } catch {
    /* ignore if not open */
  }
}

function broadcastToOffscreen(message: ExtensionMessage): void {
  chrome.runtime.sendMessage(message).catch(() => {
    /* offscreen might not be open */
  })
}

// ─── Recording lifecycle ──────────────────────────────────────────────────────

async function startAutoRecord(tabId: number): Promise<{ success: boolean; error?: string }> {
  if (recordingTabId != null && recordingTabId !== tabId) {
    return { success: false, error: '另一个标签页正在录制，请先停止' }
  }

  const state = getOrCreate(tabId)
  if (!state.track?.title) {
    return { success: false, error: '未检测到正在播放的曲目，请先播放音乐' }
  }

  return new Promise((resolve) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, async (streamId) => {
      if (chrome.runtime.lastError || !streamId) {
        resolve({ success: false, error: chrome.runtime.lastError?.message ?? '无法捕获标签页音频' })
        return
      }

      try {
        await ensureOffscreen()

        broadcastToOffscreen({
          type: 'OFFSCREEN_START',
          streamId,
          track: state.track!,
        })

        recordingTabId = tabId
        state.recording = {
          active: true,
          startedAt: Date.now(),
          currentTitle: state.track!.title,
          segmentsDownloaded: 0,
        }
        state.updatedAt = Date.now()
        updateBadge(tabId)
        await persist(tabId)

        resolve({ success: true })
      } catch (err) {
        resolve({ success: false, error: String(err) })
      }
    })
  })
}

async function stopAutoRecord(tabId: number): Promise<void> {
  broadcastToOffscreen({ type: 'OFFSCREEN_STOP' })

  const state = tabStates.get(tabId)
  if (state?.recording) {
    state.recording = undefined
    state.updatedAt = Date.now()
    updateBadge(tabId)
    await persist(tabId)
  }

  recordingTabId = null
  await closeOffscreen()
}

// ─── webRequest: capture direct audio URLs ────────────────────────────────────

function isAudioUrl(url: string): boolean {
  return AUDIO_EXT_RE.test(url)
}
function isStreamingUrl(url: string): boolean {
  return url.startsWith('blob:') || /\.(m3u8|mpd)(\?|$)/i.test(url)
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || !isAudioUrl(details.url)) return
    addCandidate(details.tabId, details.url)
  },
  { urls: ['<all_urls>'] },
)

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return
    const ct = details.responseHeaders?.find(
      (h) => h.name.toLowerCase() === 'content-type',
    )?.value
    if (!ct || !AUDIO_MIME_RE.test(ct)) return
    addCandidate(details.tabId, details.url, ct.split(';')[0].trim())
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
)

function addCandidate(tabId: number, url: string, mime?: string): void {
  const state = getOrCreate(tabId)
  const baseUrl = url.split('?')[0]
  const idx = state.candidates.findIndex((c) => c.url.split('?')[0] === baseUrl)
  const existing = idx >= 0 ? state.candidates[idx] : undefined
  const effectiveMime = mime ?? existing?.mime
  const ext = inferExt(url, effectiveMime)

  const candidate: AudioCandidate = {
    url,
    mime: effectiveMime,
    ext,
    isStreaming: isStreamingUrl(url),
    hasChunks: existing?.hasChunks ?? false,
    capturedAt: Date.now(),
    tabId,
  }

  if (idx >= 0) {
    state.candidates[idx] = candidate
  } else {
    state.candidates.unshift(candidate)
    if (state.candidates.length > MAX_CANDIDATES) state.candidates.pop()
  }

  state.updatedAt = Date.now()
  updateBadge(tabId)
  persist(tabId)
}

// ─── Tab lifecycle ────────────────────────────────────────────────────────────

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (recordingTabId === tabId) {
    await stopAutoRecord(tabId)
  }
  tabStates.delete(tabId)
  chrome.storage.session.remove(`tab_${tabId}`)
})

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    // Stop recording if the user navigates away
    if (recordingTabId === tabId) {
      await stopAutoRecord(tabId)
    }
    const state = tabStates.get(tabId)
    if (state) {
      state.track = undefined
      state.candidates = []
      state.isDrm = false
      state.recording = undefined
      state.hasLyrics = undefined
      state.lyricsHasTranslation = undefined
      state.updatedAt = Date.now()
    }
    updateBadge(tabId)
    persist(tabId)
  }
})

// ─── Message handling ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, sender, sendResponse) => {
    const senderTabId = sender.tab?.id

    // ── Metadata from content script ──────────────────────────────────────────
    if (message.type === 'METADATA_UPDATE') {
      if (senderTabId == null) return false
      const state = getOrCreate(senderTabId)
      const prevTitle = state.track?.title
      state.track = mergeTrack(state.track, message.track)
      state.updatedAt = Date.now()
      updateBadge(senderTabId)
      persist(senderTabId)

      // If recording this tab and track changed, segment the recording
      if (
        recordingTabId === senderTabId &&
        state.recording?.active &&
        prevTitle &&
        prevTitle !== message.track.title
      ) {
        state.recording.currentTitle = message.track.title
        broadcastToOffscreen({ type: 'OFFSCREEN_SEGMENT', newTrack: message.track })
        persist(senderTabId)
      }
      return false
    }

    // ── Direct audio URL from content script ──────────────────────────────────
    if (message.type === 'AUDIO_SOURCE_FOUND') {
      if (senderTabId == null || !message.url) return false
      addCandidate(senderTabId, message.url)
      return false
    }

    // ── DRM detected ──────────────────────────────────────────────────────────
    if (message.type === 'DRM_DETECTED') {
      if (senderTabId == null) return false
      const state = getOrCreate(senderTabId)
      state.isDrm = true
      state.updatedAt = Date.now()
      updateBadge(senderTabId)
      persist(senderTabId)
      return false
    }

    // ── Playback state from content script ────────────────────────────────────
    if (message.type === 'PLAYBACK_STATE') {
      if (senderTabId == null) return false
      // If recording and track ended, segment to finalize the download
      if (message.ended && recordingTabId === senderTabId) {
        const state = tabStates.get(senderTabId)
        if (state?.recording?.active && state.track) {
          // Use a dummy "waiting" track to flush; the real next track will come via METADATA_UPDATE
          broadcastToOffscreen({
            type: 'OFFSCREEN_SEGMENT',
            newTrack: { ...state.track, title: '等待下一曲...', capturedAt: Date.now() },
          })
        }
      }
      return false
    }

    // ── MSE chunks accumulating (mark the MSE candidate) ─────────────────────
    if (message.type === 'CHUNKS_READY') {
      if (senderTabId == null) return false
      const state = getOrCreate(senderTabId)
      const existing = state.candidates.find((c) => c.isStreaming && c.hasChunks)
      if (existing) {
        existing.capturedAt = Date.now()
      } else {
        state.candidates.unshift({
          url: 'mse://stream',
          mime: `audio/${message.ext === 'webm' ? 'webm' : 'mp4'}`,
          ext: message.ext,
          isStreaming: true,
          hasChunks: true,
          capturedAt: Date.now(),
          tabId: senderTabId,
        })
      }
      state.updatedAt = Date.now()
      updateBadge(senderTabId)
      persist(senderTabId)
      return false
    }

    // ── Offscreen: segment downloaded ─────────────────────────────────────────
    if (message.type === 'RECORDING_SEGMENT_DONE') {
      if (recordingTabId != null) {
        const state = tabStates.get(recordingTabId)
        if (state?.recording) {
          state.recording.segmentsDownloaded++
          state.updatedAt = Date.now()
          persist(recordingTabId)
        }
      }
      return false
    }

    // ── Popup: start auto-record ──────────────────────────────────────────────
    if (message.type === 'START_AUTO_RECORD') {
      startAutoRecord(message.tabId).then(sendResponse)
      return true // async
    }

    // ── Popup: stop auto-record ───────────────────────────────────────────────
    if (message.type === 'STOP_AUTO_RECORD') {
      stopAutoRecord(message.tabId).then(() => {
        sendResponse({ success: true })
      })
      return true // async
    }

    // ── Popup: get state ──────────────────────────────────────────────────────
    if (message.type === 'GET_STATE') {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0]
        if (!tab?.id) { sendResponse(null); return }
        sendResponse(tabStates.get(tab.id) ?? null)
      })
      return true // async
    }

    // ── Popup: download direct URL ────────────────────────────────────────────
    if (message.type === 'DOWNLOAD_URL') {
      const { candidateUrl, candidateExt, candidateMime, track } = message
      const ext = candidateExt || inferExt(candidateUrl, candidateMime)
      const filename = buildFilename(track.artist, track.title, ext)

      chrome.downloads.download({ url: candidateUrl, filename, saveAs: false }, (id) => {
        if (chrome.runtime.lastError || id == null) {
          sendResponse({ type: 'DOWNLOAD_RESPONSE', success: false, error: chrome.runtime.lastError?.message ?? '下载失败' })
        } else {
          sendResponse({ type: 'DOWNLOAD_RESPONSE', success: true, filename })
        }
      })
      return true // async
    }

    // ── Popup: download MSE stream ────────────────────────────────────────────
    if (message.type === 'DOWNLOAD_MSE') {
      const { tabId, track } = message

      chrome.tabs.sendMessage(tabId, { type: 'GET_CHUNKS' }, (response: MsgChunksData) => {
        if (chrome.runtime.lastError || !response?.dataUri) {
          sendResponse({ type: 'DOWNLOAD_RESPONSE', success: false, error: '无法获取音频数据，请重新播放后重试' })
          return
        }

        const filename = response.filename || buildFilename(track.artist, track.title, 'm4a')

        chrome.downloads.download(
          { url: response.dataUri, filename, saveAs: false },
          (id) => {
            if (chrome.runtime.lastError || id == null) {
              sendResponse({ type: 'DOWNLOAD_RESPONSE', success: false, error: chrome.runtime.lastError?.message ?? '下载失败' })
            } else {
              sendResponse({ type: 'DOWNLOAD_RESPONSE', success: true, filename })
            }
          },
        )
      })
      return true // async
    }

    // ── Popup: convert to MP3 ─────────────────────────────────────────────────
    if (message.type === 'CONVERT_TO_MP3') {
      const { tabId, sourceUrl, fromMse, track } = message

      const doConvert = async (): Promise<void> => {
        let dataUri: string

        if (fromMse) {
          // Fetch the MSE chunks assembled data URI from the content script
          const chunks = await new Promise<MsgChunksData | null>((resolve) => {
            chrome.tabs.sendMessage(tabId, { type: 'GET_CHUNKS' }, (r) => {
              resolve(chrome.runtime.lastError ? null : r)
            })
          })
          if (!chunks?.dataUri) {
            sendResponse({
              type: 'DOWNLOAD_RESPONSE',
              success: false,
              error: '无法获取 MSE 音频数据，请重新播放后重试',
            })
            return
          }
          dataUri = chunks.dataUri
        } else if (sourceUrl) {
          // Pass URL directly — offscreen will fetch it (extension page has CORS bypass)
          dataUri = sourceUrl
        } else {
          sendResponse({ type: 'DOWNLOAD_RESPONSE', success: false, error: '无音频来源' })
          return
        }

        try {
          await ensureOffscreen()
        } catch (err) {
          sendResponse({
            type: 'DOWNLOAD_RESPONSE',
            success: false,
            error: `无法打开处理文档: ${String(err)}`,
          })
          return
        }

        const requestId = ++convertReqId
        pendingConverts.set(requestId, sendResponse)

        broadcastToOffscreen({ type: 'OFFSCREEN_CONVERT', requestId, dataUri, track })
      }

      doConvert()
      return true // async
    }

    // ── Offscreen → background: MP3 convert result ────────────────────────────
    if (message.type === 'CONVERT_RESULT') {
      const cb = pendingConverts.get(message.requestId)
      if (cb) {
        pendingConverts.delete(message.requestId)
        if (message.success && message.dataUri && message.filename) {
          chrome.downloads.download(
            { url: message.dataUri, filename: message.filename, saveAs: false },
            (id) => {
              if (chrome.runtime.lastError || id == null) {
                cb({
                  type: 'DOWNLOAD_RESPONSE',
                  success: false,
                  error: chrome.runtime.lastError?.message ?? '下载失败',
                })
              } else {
                cb({
                  type: 'DOWNLOAD_RESPONSE',
                  success: true,
                  filename: message.filename,
                })
              }
            },
          )
        } else {
          cb({
            type: 'DOWNLOAD_RESPONSE',
            success: false,
            filename: message.filename,
            error: message.error ?? '转码失败',
          })
        }
      }
      // Close offscreen if no active recording (convert was the last task)
      if (recordingTabId == null) closeOffscreen()
      return false
    }

    // ── Content → background: lyrics captured ────────────────────────────────
    if (message.type === 'LYRICS_READY') {
      if (senderTabId == null) return false
      const state = getOrCreate(senderTabId)
      state.hasLyrics = true
      state.lyricsHasTranslation = message.hasTranslation
      state.updatedAt = Date.now()
      persist(senderTabId)
      return false
    }

    // ── Popup: download lyrics ────────────────────────────────────────────────
    if (message.type === 'DOWNLOAD_LYRICS') {
      const { tabId, track } = message

      chrome.tabs.sendMessage(tabId, { type: 'GET_LYRICS' }, (response: MsgLyricsData) => {
        ;(async () => {
          if (chrome.runtime.lastError) {
            sendResponse({
              type: 'DOWNLOAD_RESPONSE',
              success: false,
              error: '无法连接到页面，请刷新后重试',
            })
            return
          }

          let lrcText = response?.lrcText ?? ''
          const filename = response?.filename || buildFilename(track.artist, track.title, 'lrc')

          // Layer 1: if content script gave us an API URL, fetch it here.
          // The background service worker has host_permissions → no CORS, and
          // credentials:'include' carries the user's session cookies automatically.
          if (!lrcText && response?.apiUrl) {
            try {
              const res = await fetch(response.apiUrl, { credentials: 'include' })
              const body = await res.text()
              const adapter = getAdapter(response.host ?? '')
              const parsed = adapter.parseLyric?.(response.apiUrl, body)
              if (parsed?.lrc) {
                lrcText = buildBilingualLrc(parsed.lrc, parsed.tlyric)
              }
            } catch {
              // fall through to "no lyrics" error
            }
          }

          if (!lrcText) {
            sendResponse({
              type: 'DOWNLOAD_RESPONSE',
              success: false,
              error: '未捕获到歌词，请播放音乐后重试',
            })
            return
          }

          // Encode the LRC text as a UTF-8 data URI for chrome.downloads.download
          const encoded = new TextEncoder().encode(lrcText)
          const b64 = uint8ToBase64(encoded)
          const dataUri = `data:text/plain;charset=utf-8;base64,${b64}`

          chrome.downloads.download({ url: dataUri, filename, saveAs: false }, (id) => {
            if (chrome.runtime.lastError || id == null) {
              sendResponse({
                type: 'DOWNLOAD_RESPONSE',
                success: false,
                error: chrome.runtime.lastError?.message ?? '歌词下载失败',
              })
            } else {
              sendResponse({ type: 'DOWNLOAD_RESPONSE', success: true, filename })
            }
          })
        })()
      })
      return true // async
    }

    return false
  },
)

// ─── Init ─────────────────────────────────────────────────────────────────────

loadPersisted().then(() => {
  console.log('[音乐捕获] background service worker ready')
})
