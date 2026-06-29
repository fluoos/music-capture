/**
 * content/index.ts  —  runs in ISOLATED world at document_idle
 *
 * Responsibilities:
 *  1. Poll for track metadata (mediaSession + platform DOM adapters)
 *  2. Listen to postMessages from the MAIN world interceptor
 *     - Accumulate MSE audio chunks
 *     - Detect DRM
 *  3. Respond to background requests: GET_CHUNKS → return assembled data URI
 *  4. Report audio <audio>.currentSrc to background
 */

import type { ExtensionMessage, PageMessage, TrackInfo } from '../shared/types'
import type { LyricResult } from '../shared/lyrics'
import { getAdapter } from '../shared/platforms'
import { buildFilename, inferExt, uint8ToBase64, concatUint8Arrays } from '../shared/filename'
import { buildBilingualLrc } from '../shared/lyrics'

// ─── MSE chunk accumulation ───────────────────────────────────────────────────

/** 50 MB cap to avoid unbounded memory growth */
const CHUNK_SIZE_LIMIT = 50 * 1024 * 1024

interface ChunkStore {
  initSegment: Uint8Array | null
  mediaSegments: Uint8Array[]
  totalBytes: number
  mime: string
}

let chunkStore: ChunkStore = {
  initSegment: null,
  mediaSegments: [],
  totalBytes: 0,
  mime: 'audio/mp4',
}

let isDrm = false

// ─── Lyric store ──────────────────────────────────────────────────────────────

/** Cached lyric result for the currently-playing track (cleared on track change). */
let lyricStore: LyricResult | null = null

/**
 * Count the number of timed lines ([mm:ss...]) in an LRC string.
 * Used to compare completeness: prefer the richer of two captures so a later
 * partial/fragment response can't overwrite a previously-captured full lyric.
 */
function countTimedLines(lrc: string): number {
  return (lrc.match(/\[\d{2}:\d{2}/g) ?? []).length
}

function resetLyrics(): void {
  lyricStore = null
}

function resetChunks(): void {
  chunkStore = { initSegment: null, mediaSegments: [], totalBytes: 0, mime: 'audio/mp4' }
  isDrm = false
}

function addChunk(isInit: boolean, data: string, mime: string): void {
  // Decode base64 → Uint8Array
  try {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)

    if (chunkStore.totalBytes + bytes.length > CHUNK_SIZE_LIMIT) return

    chunkStore.mime = mime.split(';')[0].trim() || chunkStore.mime

    if (isInit) {
      // New song starting — reset and store init segment
      chunkStore.initSegment = bytes
      chunkStore.mediaSegments = []
      chunkStore.totalBytes = bytes.length
    } else {
      chunkStore.mediaSegments.push(bytes)
      chunkStore.totalBytes += bytes.length
    }

    // Notify background that chunks are accumulating
    if (chunkStore.initSegment && chunkStore.mediaSegments.length > 0) {
      safeSend({
        type: 'CHUNKS_READY',
        totalBytes: chunkStore.totalBytes,
        ext: mimeToExt(chunkStore.mime),
      })
    }
  } catch {
    // ignore decode errors
  }
}

function mimeToExt(mime: string): string {
  if (mime.includes('flac')) return 'flac'
  if (mime.includes('webm') || mime.includes('opus')) return 'webm'
  if (mime.includes('ogg')) return 'ogg'
  return 'm4a'
}

/** Assemble all chunks into a data URI */
function assembleDataUri(): string | null {
  if (!chunkStore.initSegment) return null
  const all = [chunkStore.initSegment, ...chunkStore.mediaSegments]
  const merged = concatUint8Arrays(all)
  const b64 = uint8ToBase64(merged)
  const mime = chunkStore.mime || 'audio/mp4'
  return `data:${mime};base64,${b64}`
}

// ─── Listen to MAIN world postMessages ────────────────────────────────────────

window.addEventListener('message', (event: MessageEvent) => {
  // Only accept messages from the same window (our interceptor)
  if (event.source !== window) return
  const msg = event.data as PageMessage
  if (!msg?.__mc) return

  if (msg.kind === 'chunk') {
    addChunk(msg.isInit, msg.data, msg.mime)
  } else if (msg.kind === 'drm') {
    isDrm = true
    safeSend({ type: 'DRM_DETECTED' })
  } else if (msg.kind === 'reset') {
    resetChunks()
  } else if (msg.kind === 'lyric') {
    // Try to parse the response with the current platform's adapter
    try {
      const adapter = getAdapter(location.hostname)
      const result = adapter.parseLyric?.(msg.url, msg.body)
      if (result?.lrc) {
        // Richer-wins: only replace the cached lyric if the new one has at least
        // as many timed lines as the existing one.  This prevents a later partial
        // response (e.g. a per-phrase karaoke fragment) from overwriting the full
        // lyric that was captured earlier.
        const newCount = countTimedLines(result.lrc)
        const oldCount = lyricStore ? countTimedLines(lyricStore.lrc) : 0
        if (!lyricStore || newCount >= oldCount) {
          lyricStore = result
          safeSend({ type: 'LYRICS_READY', hasTranslation: !!result.tlyric })
        }
      }
    } catch {
      // Never break content script due to parsing errors
    }
  }
})

// ─── Metadata polling ─────────────────────────────────────────────────────────

let lastTrackKey = ''
let pollTimer: ReturnType<typeof setInterval> | null = null

/** Timers for retrying metadata after a media event (handles delayed mediaSession updates) */
let retryTimers: ReturnType<typeof setTimeout>[] = []

function clearRetries(): void {
  retryTimers.forEach(clearTimeout)
  retryTimers = []
}

function collectTrack(): TrackInfo | null {
  const adapter = getAdapter(location.hostname)
  const title = adapter.getTitle()
  if (!title) return null
  return {
    title,
    artist: adapter.getArtist() ?? '',
    artwork: adapter.getArtwork() ?? undefined,
    platform: adapter.name,
    pageUrl: location.href,
    capturedAt: Date.now(),
  }
}

function pollMetadata(): void {
  const track = collectTrack()
  if (!track) return

  const key = `${track.title}|${track.artist}`
  if (key === lastTrackKey) return
  lastTrackKey = key

  // New track — reset MSE chunks and lyrics so we don't mix songs
  resetChunks()
  resetLyrics()
  safeSend({ type: 'METADATA_UPDATE', track })
}

function pollAudioSrc(): void {
  const el = Array.from(document.querySelectorAll<HTMLMediaElement>('audio, video')).find(
    (m) => !m.paused && m.currentSrc && !m.currentSrc.startsWith('blob:'),
  )
  if (el?.currentSrc) {
    safeSend({ type: 'AUDIO_SOURCE_FOUND', url: el.currentSrc })
  }
}

function startPolling(): void {
  if (pollTimer != null) return
  pollMetadata()
  pollAudioSrc()
  pollTimer = setInterval(() => {
    pollMetadata()
    pollAudioSrc()
  }, 2000)
}

function stopPolling(): void {
  if (pollTimer != null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

// React immediately on media play events
document.addEventListener(
  'play',
  (e) => {
    if (e.target instanceof HTMLMediaElement) {
      safeSend({ type: 'PLAYBACK_STATE', playing: true, ended: false })
      // Schedule retries: navigator.mediaSession.metadata may update async
      // (music platforms like 网易云 set it after the play event fires)
      clearRetries()
      for (const delay of [400, 1000, 2200]) {
        retryTimers.push(setTimeout(() => { pollMetadata(); pollAudioSrc() }, delay))
      }
    }
  },
  true,
)

document.addEventListener(
  'pause',
  (e) => {
    if (e.target instanceof HTMLMediaElement) {
      safeSend({ type: 'PLAYBACK_STATE', playing: false, ended: false })
    }
  },
  true,
)

document.addEventListener(
  'ended',
  (e) => {
    if (e.target instanceof HTMLMediaElement) {
      safeSend({ type: 'PLAYBACK_STATE', playing: false, ended: true })
    }
  },
  true,
)

// loadstart fires when a new media source starts loading.
// Many streaming players (e.g. 网易云) switch audio.src to the next track instead
// of letting `ended` fire — loadstart is the most reliable song-change indicator.
document.addEventListener(
  'loadstart',
  (e) => {
    if (e.target instanceof HTMLMediaElement) {
      clearRetries()
      for (const delay of [400, 1000, 2200]) {
        retryTimers.push(setTimeout(() => { pollMetadata(); pollAudioSrc() }, delay))
      }
    }
  },
  true,
)

document.addEventListener('loadedmetadata', () => {
  // Also retry here in case loadstart was missed
  clearRetries()
  for (const delay of [200, 800, 2000]) {
    retryTimers.push(setTimeout(() => pollMetadata(), delay))
  }
}, true)

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') startPolling()
})

// ─── Message handler: respond to background requests ─────────────────────────

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse) => {
    if (message.type === 'GET_CHUNKS') {
      const dataUri = assembleDataUri()
      if (!dataUri) {
        sendResponse({ type: 'CHUNKS_DATA', dataUri: '', filename: '' })
        return false
      }
      const track = collectTrack()
      const ext = mimeToExt(chunkStore.mime)
      const filename = buildFilename(track?.artist ?? '', track?.title ?? 'audio', ext)
      sendResponse({ type: 'CHUNKS_DATA', dataUri, filename })
      return false
    }

    if (message.type === 'GET_LYRICS') {
      const track = collectTrack()
      const adapter = getAdapter(location.hostname)

      let lrcText = ''
      let apiUrl: string | undefined
      const host = location.hostname
      let hasTranslation: boolean | undefined

      if (lyricStore?.lrc) {
        // Layer 1: cached interception result — use it (may include translation)
        lrcText = buildBilingualLrc(lyricStore.lrc, lyricStore.tlyric)
        hasTranslation = !!lyricStore.tlyric
      } else {
        // Layer 2: can background fetch the lyric API by song ID? (e.g. 网易云)
        const songId = adapter.getSongId?.()
        if (songId && adapter.buildLyricApiUrl) {
          apiUrl = adapter.buildLyricApiUrl(songId)
        } else {
          // Layer 3: DOM scrape fallback (no timestamps, best-effort)
          lrcText = adapter.getLyricsFromDom?.() ?? ''
        }
      }

      const filename = buildFilename(
        track?.artist ?? '',
        track?.title ?? 'lyrics',
        'lrc',
      )
      sendResponse({ type: 'LYRICS_DATA', lrcText, filename, apiUrl, host, hasTranslation })
      return false
    }

    return false
  },
)

// ─── Helpers ──────────────────────────────────────────────────────────────────

function safeSend(msg: ExtensionMessage): void {
  chrome.runtime.sendMessage(msg).catch(() => stopPolling())
}

// ─── Init ─────────────────────────────────────────────────────────────────────

startPolling()
