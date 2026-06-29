/**
 * offscreen/offscreen.ts  —  MV3 Offscreen Document
 *
 * Two independent pipelines share this document:
 *
 * 1. TAB AUDIO RECORDING
 *   getUserMedia(tab streamId)
 *     → AudioContext → ScriptProcessorNode (4096 frames)
 *     → onaudioprocess: Float32→Int16 → lamejs Mp3Encoder (192 kbps)
 *     → AudioContext.destination  (user still hears audio)
 *
 * 2. MP3 TRANSCODING (non-MP3 → MP3 320 kbps)
 *   ArrayBuffer (from fetch or MSE data URI)
 *     → AudioContext.decodeAudioData
 *     → encodePcmToMp3(channels, sampleRate, 320)
 *     → background downloads the encoded data URI
 *
 * Messages received from background:
 *   OFFSCREEN_START    { streamId, track }     – begin recording
 *   OFFSCREEN_SEGMENT  { newTrack }            – flush segment, start next
 *   OFFSCREEN_STOP                             – flush & tear down recording
 *   OFFSCREEN_CONVERT  { requestId, dataUri, track } – transcode to MP3
 *
 * Messages sent to background:
 *   RECORDING_SEGMENT_DONE  { filename, durationMs }
 *   CONVERT_RESULT          { requestId, success, filename?, error? }
 */

import { Mp3Encoder } from '@breezystack/lamejs'
import type { ExtensionMessage, TrackInfo } from '../shared/types'
import { buildFilename, uint8ToBase64, base64ToUint8 } from '../shared/filename'

// ─── Recording state ──────────────────────────────────────────────────────────

interface RecorderState {
  ctx: AudioContext
  source: MediaStreamAudioSourceNode
  processor: ScriptProcessorNode
  stream: MediaStream
  encoder: Mp3Encoder
  chunks: Int8Array[]
  track: TrackInfo
  segmentStartMs: number
  sampleRate: number
  channels: number
}

let recorder: RecorderState | null = null

/** Minimum segment duration to avoid saving noise/ads (3 seconds) */
const MIN_SEGMENT_MS = 3000
/** MP3 bitrate for live recording */
const RECORD_KBPS = 192
/** MP3 bitrate for file transcoding */
const CONVERT_KBPS = 320
/** Max encoded block size fed to lamejs at once (in samples) — per lamejs spec: 1152 */
const LAME_BLOCK = 1152

// ─── PCM helpers ──────────────────────────────────────────────────────────────

function float32ToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]))
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff)
  }
  return out
}

function concatInt8(arrays: Int8Array[]): Uint8Array {
  const total = arrays.reduce((n, a) => n + a.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const a of arrays) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offset)
    offset += a.length
  }
  return out
}

/**
 * Encode an array of Float32 PCM channel buffers to an MP3 Uint8Array.
 * Works for mono (1 channel) and stereo (2 channels).
 * Uses LAME_BLOCK (1152) sample blocks as required by lamejs.
 */
function encodePcmToMp3(
  channels: Float32Array[],
  sampleRate: number,
  kbps: number,
): Uint8Array {
  const nChannels = Math.min(channels.length, 2) as 1 | 2
  const encoder = new Mp3Encoder(nChannels, sampleRate, kbps)
  const chunks: Int8Array[] = []
  const len = channels[0].length

  for (let i = 0; i < len; i += LAME_BLOCK) {
    const left = float32ToInt16(channels[0].subarray(i, i + LAME_BLOCK))
    const right = nChannels === 2
      ? float32ToInt16(channels[1].subarray(i, i + LAME_BLOCK))
      : left

    const buf = encoder.encodeBuffer(left, right)
    if (buf.length > 0) chunks.push(new Int8Array(buf))
  }

  const tail = encoder.flush()
  if (tail.length > 0) chunks.push(new Int8Array(tail))

  return concatInt8(chunks)
}

// ─── Recording: flush + lifecycle ────────────────────────────────────────────

function flushSegment(state: RecorderState): string | null {
  const durationMs = Date.now() - state.segmentStartMs

  const tail = state.encoder.flush()
  if (tail.length > 0) state.chunks.push(new Int8Array(tail))

  if (durationMs < MIN_SEGMENT_MS || state.chunks.length === 0) {
    state.chunks = []
    return null
  }

  const mp3Bytes = concatInt8(state.chunks)
  state.chunks = []

  const b64 = uint8ToBase64(mp3Bytes)
  const dataUri = `data:audio/mpeg;base64,${b64}`
  const filename = buildFilename(state.track.artist, state.track.title, 'mp3')

  chrome.downloads.download({ url: dataUri, filename, saveAs: false }, () => {
    const err = chrome.runtime.lastError
    if (!err) {
      chrome.runtime.sendMessage({
        type: 'RECORDING_SEGMENT_DONE',
        filename,
        durationMs,
      } satisfies ExtensionMessage)
    }
  })

  return filename
}

async function startRecording(streamId: string, track: TrackInfo): Promise<void> {
  if (recorder) await stopRecording()

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      // @ts-expect-error chromeMediaSource is a Chrome-specific extension
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  })

  const ctx = new AudioContext()
  const source = ctx.createMediaStreamSource(stream)
  const sampleRate = ctx.sampleRate
  const channels = 2

  // eslint-disable-next-line deprecation/deprecation
  const processor = ctx.createScriptProcessor(4096, channels, channels)
  const encoder = new Mp3Encoder(channels, sampleRate, RECORD_KBPS)

  recorder = {
    ctx, source, processor, stream, encoder,
    chunks: [], track, segmentStartMs: Date.now(), sampleRate, channels,
  }

  processor.onaudioprocess = (event) => {
    if (!recorder) return
    const left = float32ToInt16(event.inputBuffer.getChannelData(0))
    const right = float32ToInt16(event.inputBuffer.getChannelData(1))
    const mp3buf = recorder.encoder.encodeBuffer(left, right)
    if (mp3buf.length > 0) recorder.chunks.push(new Int8Array(mp3buf))
  }

  source.connect(processor)
  processor.connect(ctx.destination)  // passthrough — user still hears audio
  console.log('[offscreen] recording started:', track.title, `@ ${sampleRate}Hz ${RECORD_KBPS}kbps`)
}

function segmentRecording(newTrack: TrackInfo): void {
  if (!recorder) return
  flushSegment(recorder)
  recorder.encoder = new Mp3Encoder(recorder.channels, recorder.sampleRate, RECORD_KBPS)
  recorder.chunks = []
  recorder.track = newTrack
  recorder.segmentStartMs = Date.now()
  console.log('[offscreen] new segment started:', newTrack.title)
}

async function stopRecording(): Promise<void> {
  if (!recorder) return
  flushSegment(recorder)
  try {
    recorder.processor.disconnect()
    recorder.source.disconnect()
    recorder.stream.getTracks().forEach((t) => t.stop())
    await recorder.ctx.close()
  } catch { /* ignore teardown errors */ }
  recorder = null
  console.log('[offscreen] recording stopped')
}

// ─── Transcoding pipeline ─────────────────────────────────────────────────────

/**
 * Convert an audio data URI or plain URL to MP3 320kbps.
 * Uses AudioContext.decodeAudioData which supports mp3/aac/flac/ogg/opus/wav.
 */
async function convertToMp3(
  requestId: number,
  dataUri: string,
  track: TrackInfo,
): Promise<void> {
  let arrayBuffer: ArrayBuffer

  try {
    if (dataUri.startsWith('data:')) {
      // Strip data URI prefix: "data:<mime>;base64,<b64data>"
      const commaIdx = dataUri.indexOf(',')
      const b64 = dataUri.slice(commaIdx + 1)
      arrayBuffer = base64ToUint8(b64).buffer as ArrayBuffer
    } else {
      // Plain URL — fetch with credentials so platform cookies are sent
      const resp = await fetch(dataUri, { credentials: 'include' })
      if (!resp.ok) throw new Error(`HTTP ${resp.status} ${resp.statusText}`)
      arrayBuffer = await resp.arrayBuffer()
    }
  } catch (err) {
    chrome.runtime.sendMessage({
      type: 'CONVERT_RESULT',
      requestId,
      success: false,
      error: `获取音频失败: ${String(err)}`,
    } satisfies ExtensionMessage)
    return
  }

  let decoded: AudioBuffer
  try {
    const ctx = new AudioContext()
    decoded = await new Promise<AudioBuffer>((resolve, reject) => {
      ctx.decodeAudioData(arrayBuffer, resolve, reject)
    })
    await ctx.close()
  } catch (err) {
    chrome.runtime.sendMessage({
      type: 'CONVERT_RESULT',
      requestId,
      success: false,
      error: `解码音频失败: ${String(err)}（格式可能不受支持）`,
    } satisfies ExtensionMessage)
    return
  }

  try {
    // Extract all channels (up to 2)
    const nCh = Math.min(decoded.numberOfChannels, 2)
    const channelData: Float32Array[] = []
    for (let i = 0; i < nCh; i++) channelData.push(decoded.getChannelData(i))

    const mp3Bytes = encodePcmToMp3(channelData, decoded.sampleRate, CONVERT_KBPS)
    const b64 = uint8ToBase64(mp3Bytes)
    const dataUri = `data:audio/mpeg;base64,${b64}`
    const filename = buildFilename(track.artist, track.title, 'mp3')

    chrome.runtime.sendMessage({
      type: 'CONVERT_RESULT',
      requestId,
      success: true,
      filename,
      dataUri,
    } satisfies ExtensionMessage)
    console.log('[offscreen] convert encoded:', filename)
  } catch (err) {
    chrome.runtime.sendMessage({
      type: 'CONVERT_RESULT',
      requestId,
      success: false,
      error: `编码 MP3 失败: ${String(err)}`,
    } satisfies ExtensionMessage)
  }
}

// ─── Message handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, _sendResponse) => {
  if (message.type === 'OFFSCREEN_START') {
    startRecording(message.streamId, message.track).catch((err) => {
      console.error('[offscreen] startRecording error:', err)
    })
    return false
  }

  if (message.type === 'OFFSCREEN_SEGMENT') {
    segmentRecording(message.newTrack)
    return false
  }

  if (message.type === 'OFFSCREEN_STOP') {
    stopRecording().catch((err) => {
      console.error('[offscreen] stopRecording error:', err)
    })
    return false
  }

  if (message.type === 'OFFSCREEN_CONVERT') {
    convertToMp3(message.requestId, message.dataUri, message.track).catch((err) => {
      console.error('[offscreen] convertToMp3 error:', err)
      chrome.runtime.sendMessage({
        type: 'CONVERT_RESULT',
        requestId: message.requestId,
        success: false,
        error: String(err),
      } satisfies ExtensionMessage)
    })
    return false
  }

  return false
})

console.log('[offscreen] document initialized')
