/**
 * content/interceptor.ts  —  runs in MAIN world at document_start
 *
 * Responsibilities:
 *  1. Patch SourceBuffer.appendBuffer to intercept MSE audio chunks
 *  2. Patch MediaSource.addSourceBuffer to capture the stream MIME type
 *  3. Patch navigator.requestMediaKeySystemAccess to detect DRM
 *
 * All captured data is forwarded to the ISOLATED world content script via
 * window.postMessage using the __mc namespace.
 *
 * IMPORTANT: This file runs in the page's JS context. It CANNOT use any
 * Chrome extension APIs (chrome.*, browser.*). Communication only via postMessage.
 */

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Convert an ArrayBuffer / ArrayBufferView to base64 without stack overflow */
function toBase64(input: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(
          (input as ArrayBufferView).buffer,
          (input as ArrayBufferView).byteOffset,
          (input as ArrayBufferView).byteLength,
        )
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length)))
  }
  return btoa(binary)
}

/**
 * Detect whether an ArrayBuffer is an MSE init segment.
 * MP4 init: first box is 'ftyp' or 'moov'.
 * WebM init: starts with EBML header 0x1A 0x45 0xDF 0xA3.
 */
function isInitSegment(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false
  // WebM
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true
  // MP4: box type at offset 4
  const box =
    String.fromCharCode(bytes[4]) +
    String.fromCharCode(bytes[5]) +
    String.fromCharCode(bytes[6]) +
    String.fromCharCode(bytes[7])
  return box === 'ftyp' || box === 'moov' || box === 'styp'
}

// ─── State ────────────────────────────────────────────────────────────────────

/** MIME type reported by the most recent addSourceBuffer call for audio */
let currentAudioMime = 'audio/mp4'

// ─── Patch MediaSource.addSourceBuffer ────────────────────────────────────────

const originalAddSB = MediaSource.prototype.addSourceBuffer

MediaSource.prototype.addSourceBuffer = function (mimeType: string): SourceBuffer {
  // Only care about audio source buffers
  if (mimeType.startsWith('audio/') || mimeType.includes('mp4a') || mimeType.includes('opus')) {
    currentAudioMime = mimeType
    // Notify ISOLATED world that a new audio track is starting
    window.postMessage({ __mc: true, kind: 'reset' }, '*')
  }
  return originalAddSB.call(this, mimeType)
}

// ─── Patch SourceBuffer.appendBuffer ──────────────────────────────────────────

const originalAppendBuffer = SourceBuffer.prototype.appendBuffer

SourceBuffer.prototype.appendBuffer = function (data: BufferSource): void {
  // Only intercept if we know this is an audio buffer
  // (we can't reliably distinguish audio vs video SourceBuffers here,
  //  so we filter on the parent MediaSource's audio mime state)
  try {
    const bytes =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(
            (data as ArrayBufferView).buffer,
            (data as ArrayBufferView).byteOffset,
            (data as ArrayBufferView).byteLength,
          )

    const isInit = isInitSegment(bytes)

    // Clone before transferring so the original call still works
    const clone = bytes.slice()
    const b64 = toBase64(clone)

    // Only post if reasonably sized (skip tiny control frames < 16 bytes)
    if (bytes.length >= 16) {
      window.postMessage(
        {
          __mc: true,
          kind: 'chunk',
          isInit,
          data: b64,
          mime: currentAudioMime,
        },
        '*',
      )
    }
  } catch {
    // Never break playback due to interception errors
  }

  return originalAppendBuffer.call(this, data)
}

// ─── Detect DRM (EME) ─────────────────────────────────────────────────────────

const originalRMKSA = navigator.requestMediaKeySystemAccess?.bind(navigator)

if (originalRMKSA) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(navigator as any).requestMediaKeySystemAccess = function (
    keySystem: string,
    supportedConfigurations: MediaKeySystemConfiguration[],
  ): Promise<MediaKeySystemAccess> {
    window.postMessage({ __mc: true, kind: 'drm', keySystem }, '*')
    return originalRMKSA(keySystem, supportedConfigurations)
  }
}

// ─── Capture lyric API responses ──────────────────────────────────────────────

/** Returns true when a URL looks like a lyric endpoint. */
function isLyricRequest(url: string): boolean {
  // Standard lyric/LRC/KRC endpoints (all platforms)
  if (/lyric|lrc|krc/i.test(url)) return true
  // 汽水音乐 embeds lyrics in track-detail API responses (URL contains "track"
  // but not "lyric").  Restrict to douyin.com hosts so we don't over-capture
  // on unrelated sites.  False positives are safe: parseLyric filters them out.
  if (/douyin\.com/i.test(location.hostname) && /\btrack\b/i.test(url)) return true
  return false
}

/**
 * Returns true when a response body looks like it contains lyric data.
 * Used as a secondary (content-based) capture trigger on 汽水/douyin,
 * where the lyric endpoint URL does not contain "lyric" or "track".
 * The regex is intentionally cheap — the heavy lifting (parse + filter)
 * is done downstream by parseLyric → findLyricInJson.
 */
function looksLikeLyricBody(body: string): boolean {
  return /\bsentences\b|"startMs"|"timeStartMs"|"lyric"|"lrc"|"krc"|\[\d{2}:\d{2}[.:]\d{2}/.test(body)
}

/** Post a lyric capture message to the ISOLATED world content script. */
function postLyric(url: string, body: string): void {
  if (!body) return
  try {
    window.postMessage({ __mc: true, kind: 'lyric', url, body }, '*')
  } catch {
    // Never break page functionality
  }
}

// Patch window.fetch
const originalFetch = window.fetch.bind(window)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(window as any).fetch = async function (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const response = await originalFetch(input, init)
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

    if (isLyricRequest(url)) {
      // Fast path: URL directly identifies a lyric endpoint — capture unconditionally.
      response.clone().text().then((body) => postLyric(url, body)).catch(() => {/* ignore */})
    } else if (/douyin\.com/i.test(location.hostname)) {
      // 汽水/抖音 slow path: lyric endpoint URL varies and may not contain "lyric".
      // Only read text bodies (skip audio/binary by content-type).
      const ct = response.headers.get('content-type') ?? ''
      if (/\bjson\b|\btext\b/i.test(ct)) {
        response.clone().text().then((body) => {
          if (looksLikeLyricBody(body)) postLyric(url, body)
        }).catch(() => {/* ignore */})
      }
    }
  } catch {
    // Never break page functionality
  }
  return response
}

// Patch XMLHttpRequest via prototype — safe, preserves instanceof / statics / prototype chain.
// We store the captured URL in a per-instance property (__mcUrl) to avoid any shared state.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const _origXhrOpen = XMLHttpRequest.prototype.open as (method: string, url: string | URL, ...args: any[]) => void
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(XMLHttpRequest.prototype as any).open = function (method: string, url: string | URL, ...rest: any[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(this as any).__mcUrl = typeof url === 'string' ? url : (url as URL).href
  return _origXhrOpen.call(this, method, url, ...rest)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const _origXhrSend = XMLHttpRequest.prototype.send as (...args: any[]) => void
// eslint-disable-next-line @typescript-eslint/no-explicit-any
;(XMLHttpRequest.prototype as any).send = function (...args: any[]) {
  this.addEventListener('load', () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const url = (this as any).__mcUrl as string | undefined
      if (!url) return

      // Read the response body safely regardless of responseType.
      // When responseType is 'json', accessing responseText throws — use response instead.
      let body = ''
      if (this.responseType === '' || this.responseType === 'text') {
        body = this.responseText
      } else if (this.response != null && typeof this.response === 'object') {
        try { body = JSON.stringify(this.response) } catch { /* not serialisable */ }
      }
      if (!body) return

      // Capture if URL matches a known lyric endpoint …
      if (isLyricRequest(url)) {
        postLyric(url, body)
      } else if (/douyin\.com/i.test(location.hostname) && looksLikeLyricBody(body)) {
        // … or if on douyin and the response body itself looks like lyric data.
        postLyric(url, body)
      }
    } catch {
      // Never break page functionality
    }
  })
  return _origXhrSend.apply(this, args)
}
