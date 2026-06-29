// ─── Core domain types ───────────────────────────────────────────────────────

export interface TrackInfo {
  title: string
  artist: string
  album?: string
  /** Artwork URL (http/https or data:) */
  artwork?: string
  /** Human-readable platform name */
  platform: string
  pageUrl: string
  capturedAt: number
}

export interface AudioCandidate {
  url: string
  mime?: string
  /** Inferred extension: mp3 | m4a | flac | ogg | wav | aac | webm | opus */
  ext: string
  /**
   * True when the URL is a fragmented MSE stream or blob: URL that cannot be
   * directly downloaded as a single file via a plain URL fetch.
   */
  isStreaming: boolean
  /** True when MSE chunks have been collected and a data-URI can be assembled */
  hasChunks: boolean
  capturedAt: number
  tabId: number
}

export interface TabCaptureState {
  tabId: number
  track?: TrackInfo
  /** Whether DRM (EME) was detected on this page */
  isDrm: boolean
  candidates: AudioCandidate[]
  /** Active tab-capture recording session (auto-record mode) */
  recording?: RecordingState
  /** Whether lyrics have been captured for the current track */
  hasLyrics?: boolean
  /** Whether the captured lyrics include a translation */
  lyricsHasTranslation?: boolean
  updatedAt: number
}

export interface RecordingState {
  active: boolean
  /** Unix ms when recording started */
  startedAt: number
  /** Title of the segment currently being recorded */
  currentTitle: string
  /** Number of segments already downloaded */
  segmentsDownloaded: number
}

// ─── Message types ────────────────────────────────────────────────────────────

/** Sent by ISOLATED content script to background when track metadata changes */
export interface MsgMetadataUpdate {
  type: 'METADATA_UPDATE'
  track: TrackInfo
}

/** Sent by ISOLATED content script when a plain <audio>.currentSrc is found */
export interface MsgAudioSourceFound {
  type: 'AUDIO_SOURCE_FOUND'
  url: string
}

/** Sent by ISOLATED content script when DRM is detected */
export interface MsgDrmDetected {
  type: 'DRM_DETECTED'
}

/** Sent by ISOLATED content script: MSE chunks are ready, reports total bytes */
export interface MsgChunksReady {
  type: 'CHUNKS_READY'
  totalBytes: number
  ext: string
}

/** Popup → background: get active tab capture state */
export interface MsgGetState {
  type: 'GET_STATE'
}

/** Background → popup: response to GET_STATE */
export interface MsgGetStateResponse {
  type: 'GET_STATE_RESPONSE'
  state: TabCaptureState | null
}

/** Popup → background: download a direct URL candidate */
export interface MsgDownloadUrl {
  type: 'DOWNLOAD_URL'
  candidateUrl: string
  /** Extension already inferred from response headers/candidate metadata */
  candidateExt?: string
  /** MIME already captured from response headers when available */
  candidateMime?: string
  track: TrackInfo
}

/** Popup → background: assemble & download MSE chunks from content script */
export interface MsgDownloadMse {
  type: 'DOWNLOAD_MSE'
  tabId: number
  track: TrackInfo
}

/** Background → content script: request assembled MSE data URI */
export interface MsgGetChunks {
  type: 'GET_CHUNKS'
}

/** Content script → background: assembled MSE data URI */
export interface MsgChunksData {
  type: 'CHUNKS_DATA'
  /** data:audio/mp4;base64,... URI ready for chrome.downloads.download */
  dataUri: string
  filename: string
}

export interface MsgDownloadResponse {
  type: 'DOWNLOAD_RESPONSE'
  success: boolean
  filename?: string
  error?: string
}

// ─── Tab-capture / recording messages ────────────────────────────────────────

/** Popup → background (requires user gesture): start auto-recording the active tab */
export interface MsgStartAutoRecord {
  type: 'START_AUTO_RECORD'
  tabId: number
}

/** Popup → background: stop the active recording session */
export interface MsgStopAutoRecord {
  type: 'STOP_AUTO_RECORD'
  tabId: number
}

/** Content script → background: media element play/pause/ended state */
export interface MsgPlaybackState {
  type: 'PLAYBACK_STATE'
  playing: boolean
  ended: boolean
}

// ─── Offscreen messages (background ↔ offscreen document) ────────────────────

/** Background → offscreen: start capturing the given tab stream */
export interface MsgOffscreenStart {
  type: 'OFFSCREEN_START'
  streamId: string
  track: TrackInfo
}

/** Background → offscreen: song changed — flush current segment, start new one */
export interface MsgOffscreenSegment {
  type: 'OFFSCREEN_SEGMENT'
  newTrack: TrackInfo
}

/** Background → offscreen: stop recording entirely */
export interface MsgOffscreenStop {
  type: 'OFFSCREEN_STOP'
}

/** Offscreen → background: a segment was successfully downloaded */
export interface MsgRecordingSegmentDone {
  type: 'RECORDING_SEGMENT_DONE'
  filename: string
  durationMs: number
}

// ─── MP3 转码消息 ──────────────────────────────────────────────────────────────

/** Popup → background: convert a non-MP3 audio to MP3 320kbps */
export interface MsgConvertToMp3 {
  type: 'CONVERT_TO_MP3'
  tabId: number
  /** Source: direct URL to fetch */
  sourceUrl?: string
  /** Source: use the in-memory MSE chunks (GET_CHUNKS first) */
  fromMse?: boolean
  track: TrackInfo
}

/** Background → offscreen: decode + re-encode to MP3 */
export interface MsgOffscreenConvert {
  type: 'OFFSCREEN_CONVERT'
  requestId: number
  /** base64 data URI of the source audio (from MSE chunks or fetched URL) */
  dataUri: string
  track: TrackInfo
}

/** Offscreen → background: conversion result */
export interface MsgConvertResult {
  type: 'CONVERT_RESULT'
  requestId: number
  success: boolean
  filename?: string
  /** Encoded MP3 data URI; background owns chrome.downloads access */
  dataUri?: string
  error?: string
}

// ─── 歌词消息 ──────────────────────────────────────────────────────────────────

/** Content → background: lyrics were captured for the current track */
export interface MsgLyricsReady {
  type: 'LYRICS_READY'
  hasTranslation: boolean
}

/** Background → content: request the assembled LRC text */
export interface MsgGetLyrics {
  type: 'GET_LYRICS'
}

/** Content → background: assembled LRC text + suggested filename */
export interface MsgLyricsData {
  type: 'LYRICS_DATA'
  /** Full LRC text (may be bilingual merged); empty string when no lyrics */
  lrcText: string
  filename: string
  /**
   * When the content script cannot produce lyrics but knows the lyric API URL,
   * it passes this so the background can fetch it directly (CORS-free, cookies).
   */
  apiUrl?: string
  /** Hostname of the source page — used by background to select the right parser */
  host?: string
  /** Whether the cached lyrics include a translation (set when lyricStore has tlyric) */
  hasTranslation?: boolean
}

/** Popup → background: download lyrics for the active tab's current track */
export interface MsgDownloadLyrics {
  type: 'DOWNLOAD_LYRICS'
  tabId: number
  track: TrackInfo
}

export type ExtensionMessage =
  | MsgMetadataUpdate
  | MsgAudioSourceFound
  | MsgDrmDetected
  | MsgChunksReady
  | MsgGetState
  | MsgGetStateResponse
  | MsgDownloadUrl
  | MsgDownloadMse
  | MsgGetChunks
  | MsgChunksData
  | MsgDownloadResponse
  | MsgStartAutoRecord
  | MsgStopAutoRecord
  | MsgPlaybackState
  | MsgOffscreenStart
  | MsgOffscreenSegment
  | MsgOffscreenStop
  | MsgRecordingSegmentDone
  | MsgConvertToMp3
  | MsgOffscreenConvert
  | MsgConvertResult
  | MsgLyricsReady
  | MsgGetLyrics
  | MsgLyricsData
  | MsgDownloadLyrics

// ─── Internal MAIN↔ISOLATED postMessage types ────────────────────────────────

export interface PmChunk {
  __mc: true
  kind: 'chunk'
  isInit: boolean
  /** base64-encoded audio segment bytes */
  data: string
  mime: string
}

export interface PmDrm {
  __mc: true
  kind: 'drm'
  keySystem: string
}

export interface PmReset {
  __mc: true
  kind: 'reset'
}

/** MAIN world → ISOLATED world: a lyric API response was captured */
export interface PmLyric {
  __mc: true
  kind: 'lyric'
  /** The request URL that returned this lyric response */
  url: string
  /** Raw response body text */
  body: string
}

export type PageMessage = PmChunk | PmDrm | PmReset | PmLyric
