/**
 * shared/lyrics.ts  —  Pure LRC parsing and bilingual merging utilities.
 *
 * No DOM or chrome APIs — usable in both content scripts and service workers.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LyricResult {
  /** Raw LRC text (带 [mm:ss.xx] 时间轴，或无时间轴纯文本) */
  lrc: string
  /** Optional translation LRC (same format; time tags matched to lrc) */
  tlyric?: string
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/** LRC timestamp pattern: [mm:ss.xx] or [mm:ss:xx] */
const TIME_TAG_RE = /\[(\d{2}):(\d{2})(?:[.:](\d{2,3}))?\]/

interface LrcLine {
  ms: number      // timestamp in milliseconds
  text: string
  tag: string     // original tag string, e.g. "[02:14.32]"
}

/** Parse an LRC string into timed lines (ignores meta tags like [ti:], [ar:]). */
function parseLrcLines(lrc: string): LrcLine[] {
  const lines: LrcLine[] = []
  for (const raw of lrc.split('\n')) {
    const trimmed = raw.trim()
    const m = TIME_TAG_RE.exec(trimmed)
    if (!m) continue
    const min = parseInt(m[1], 10)
    const sec = parseInt(m[2], 10)
    const centStr = m[3] ?? '00'
    // Support both 2-digit centiseconds and 3-digit milliseconds
    const ms = min * 60_000 + sec * 1_000 + (centStr.length === 3
      ? parseInt(centStr, 10)
      : parseInt(centStr, 10) * 10)
    const text = trimmed.slice(m[0].length).trim()
    lines.push({ ms, text, tag: m[0] })
  }
  // Sort by timestamp in case the LRC is unordered
  lines.sort((a, b) => a.ms - b.ms)
  return lines
}

/** Extract non-timed meta header lines (e.g. [ti:xxx], [ar:xxx], [al:xxx]) */
function extractMetaLines(lrc: string): string[] {
  const meta: string[] = []
  for (const raw of lrc.split('\n')) {
    const trimmed = raw.trim()
    // Meta tags: [key:value] where key is alpha
    if (/^\[[a-zA-Z]+:/.test(trimmed) && !TIME_TAG_RE.test(trimmed)) {
      meta.push(trimmed)
    }
  }
  return meta
}

// ─── ByteDance lyric extraction helpers ──────────────────────────────────────

/** Regex to detect an LRC time tag at the start of a string or within content */
const LRC_DETECT_RE = /\[\d{2}:\d{2}[.:]\d{2}/

/** Key-name patterns for lyric and translation fields */
const LYRIC_KEY_RE = /lyric|lrc|krc/i
const TRANS_KEY_RE = /trans|tlyric/i

/** Maximum recursion depth for findLyricInJson */
const MAX_JSON_DEPTH = 8

/**
 * Convert a ByteDance-style lyric sentence array into an LRC string.
 *
 * Supports common time-field names (startMs, timeStartMs, startTime, time, start)
 * and text-field names (text, lyric, content, sentence, words[].word).
 * Returns an empty string when no usable sentences are found.
 */
export function sentencesToLrc(sentences: unknown[]): string {
  if (!Array.isArray(sentences) || sentences.length === 0) return ''
  const lines: string[] = []
  for (const s of sentences) {
    if (!s || typeof s !== 'object') continue
    const obj = s as Record<string, unknown>

    // Extract timestamp (in ms) — try field names in order of specificity
    let ms: number | null = null
    for (const key of ['startMs', 'timeStartMs', 'startTime', 'time', 'start']) {
      const v = obj[key]
      if (typeof v === 'number' && v >= 0) { ms = v; break }
    }
    if (ms === null) continue

    // Extract text — try field names in order of specificity
    let text = ''
    for (const key of ['text', 'lyric', 'content', 'sentence']) {
      const v = obj[key]
      if (typeof v === 'string' && v.trim()) { text = v.trim(); break }
    }
    // words array fallback: [{word:"x"}, ...]
    if (!text) {
      const words = obj['words']
      if (Array.isArray(words)) {
        text = words
          .map((w) =>
            w && typeof w === 'object' && 'word' in w
              ? String((w as Record<string, unknown>).word)
              : null,
          )
          .filter((w): w is string => w !== null)
          .join('')
          .trim()
      }
    }
    if (!text) continue

    // Format as [mm:ss.xx]
    const totalSec = ms / 1000
    const min = Math.floor(totalSec / 60)
    const sec = Math.floor(totalSec % 60)
    const cs = Math.floor((ms % 1000) / 10)
    const tag =
      `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`
    lines.push(`${tag}${text}`)
  }
  return lines.join('\n')
}

/**
 * Extract an LRC string (with time tags) or convert a sentence array into one.
 * Returns undefined when `val` contains no usable lyric.
 * Recurse a limited number of times to handle nested containers like {lyric:"..."}.
 */
function extractLrcText(val: unknown, depth: number): string | undefined {
  if (depth > MAX_JSON_DEPTH) return undefined
  if (typeof val === 'string') {
    return LRC_DETECT_RE.test(val) ? val : undefined
  }
  if (Array.isArray(val)) {
    const s = sentencesToLrc(val)
    return s || undefined
  }
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>
    for (const k of Object.keys(obj)) {
      const s = extractLrcText(obj[k], depth + 1)
      if (s) return s
    }
  }
  return undefined
}

/**
 * Recursively search any parsed JSON value for lyric data.
 *
 * Detection strategy (in priority order):
 *  1. A string containing LRC time tags → treat as-is
 *  2. An array of sentence objects → sentencesToLrc
 *  3. An object: recurse into keys matching LYRIC_KEY_RE first, then others
 *     — when a lyric is found, also check sibling keys matching TRANS_KEY_RE
 *
 * Returns null when nothing recognisable is found (safe to call on arbitrary
 * API responses — false-positive rate is very low).
 */
export function findLyricInJson(data: unknown): LyricResult | null {
  return _searchJson(data, 0)
}

function _searchJson(data: unknown, depth: number): LyricResult | null {
  if (depth > MAX_JSON_DEPTH || !data) return null

  // String with LRC time tags
  if (typeof data === 'string') {
    return LRC_DETECT_RE.test(data) ? { lrc: data } : null
  }

  // Array: try as sentence list
  if (Array.isArray(data)) {
    const lrc = sentencesToLrc(data)
    return lrc ? { lrc } : null
  }

  if (typeof data !== 'object') return null
  const obj = data as Record<string, unknown>
  const keys = Object.keys(obj)

  // Partition keys
  const lyricKeys = keys.filter((k) => LYRIC_KEY_RE.test(k))
  const transKeys  = keys.filter((k) => TRANS_KEY_RE.test(k))
  const otherKeys  = keys.filter((k) => !LYRIC_KEY_RE.test(k) && !TRANS_KEY_RE.test(k))

  // 1. Try lyric-named keys
  for (const key of lyricKeys) {
    const result = _searchJson(obj[key], depth + 1)
    if (result) {
      // Found main lyric — check sibling trans-named keys at same level
      for (const tkey of transKeys) {
        const tlyric = extractLrcText(obj[tkey], depth + 1)
        if (tlyric) return { ...result, tlyric }
      }
      return result
    }
  }

  // 2. Recurse into other (non-lyric, non-trans) keys
  for (const key of otherKeys) {
    const result = _searchJson(obj[key], depth + 1)
    if (result) {
      // Check sibling trans-named keys at this level too
      for (const tkey of transKeys) {
        const tlyric = extractLrcText(obj[tkey], depth + 1)
        if (tlyric) return { ...result, tlyric }
      }
      return result
    }
  }

  return null
}

// ─── Bilingual merge ──────────────────────────────────────────────────────────

/**
 * Merge original LRC with an optional translation LRC into a single bilingual
 * LRC file. For each timed line in the original, if the same timestamp exists
 * in the translation, the translation line is inserted immediately after.
 *
 * If `tlyric` is absent or empty, returns `lrc` unchanged.
 */
export function buildBilingualLrc(lrc: string, tlyric?: string): string {
  if (!tlyric?.trim()) return lrc

  const origLines = parseLrcLines(lrc)
  const transLines = parseLrcLines(tlyric)

  if (origLines.length === 0) return lrc

  // Build a map from ms → translation text (keep first match if duplicates)
  const transMap = new Map<number, string>()
  for (const t of transLines) {
    if (t.text && !transMap.has(t.ms)) {
      transMap.set(t.ms, t.text)
    }
  }

  // Build output: meta header + interleaved timed lines
  const metaLines = extractMetaLines(lrc)
  const output: string[] = [...metaLines]

  for (const line of origLines) {
    output.push(`${line.tag}${line.text}`)
    const trans = transMap.get(line.ms)
    if (trans) {
      output.push(`${line.tag}${trans}`)
    }
  }

  return output.join('\n') + '\n'
}
