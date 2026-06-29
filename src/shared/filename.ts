/** Characters illegal on Windows/Linux/macOS filesystems */
const ILLEGAL_RE = /[<>:"/\\|?*\x00-\x1f]/g

/** Collapse runs of whitespace and trim */
export function sanitize(name: string): string {
  return name.replace(ILLEGAL_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
}

const EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/vorbis': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/aac': 'aac',
  'audio/webm': 'webm',
}

const KNOWN_EXTS = new Set(['mp3', 'm4a', 'flac', 'ogg', 'opus', 'wav', 'aac', 'webm'])

/** Infer file extension from MIME type or URL. Falls back to 'mp3'. */
export function inferExt(url: string, mime?: string): string {
  if (mime) {
    const base = mime.split(';')[0].trim().toLowerCase()
    if (EXT_BY_MIME[base]) return EXT_BY_MIME[base]
  }
  const m = url.match(/\.([a-z0-9]{2,5})(?:\?|#|$)/i)
  if (m) {
    const ext = m[1].toLowerCase()
    if (KNOWN_EXTS.has(ext)) return ext
  }
  return 'mp3'
}

/** Build a clean `Artist - Title.ext` filename, falling back gracefully. */
export function buildFilename(artist: string, title: string, ext: string): string {
  const a = sanitize(artist) || 'Unknown Artist'
  const t = sanitize(title) || 'Unknown Track'
  return `${a} - ${t}.${ext}`
}

/** Convert a Uint8Array to a base64 string without stack overflow for large arrays. */
export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000 // 32 KB
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

/** Decode a base64 string to Uint8Array (inverse of uint8ToBase64). */
export function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Merge two sorted flat Uint8Arrays into a new Uint8Array. */
export function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((s, a) => s + a.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const arr of arrays) {
    out.set(arr, offset)
    offset += arr.length
  }
  return out
}
