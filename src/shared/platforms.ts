/**
 * Platform-specific metadata adapters.
 *
 * Each adapter reads from the DOM / navigator.mediaSession to extract
 * song title, artist and artwork for a known music platform.
 *
 * NOTE: This file is imported by both the ISOLATED content script and the
 * background service worker. DOM-accessing methods (getTitle, getArtist,
 * getArtwork, getLyricsFromDom) must only be called from the content script;
 * they are defined as functions so they never run at import time.
 * parseLyric / getSongId / buildLyricApiUrl are pure and safe everywhere.
 */

import { buildBilingualLrc, findLyricInJson } from './lyrics'
import type { LyricResult } from './lyrics'
import { base64ToUint8 } from './filename'

export interface PlatformAdapter {
  /** Human-readable platform name shown in the UI */
  name: string
  /** Returns true if this adapter handles the given hostname */
  matches: (hostname: string) => boolean
  getTitle: () => string | null
  getArtist: () => string | null
  getArtwork: () => string | null
  /** URL patterns that identify audio stream requests for this platform */
  audioUrlPatterns: RegExp[]
  /**
   * Parse a lyric API response body into normalised LRC strings.
   * `url` is the request URL — used to verify the response is actually a lyric endpoint.
   * Returns null when this adapter cannot handle the given URL/body.
   */
  parseLyric?: (url: string, body: string) => LyricResult | null
  /**
   * Fallback: scrape lyrics text directly from the DOM when no API response
   * was captured. Returns plain text (no timestamps). May return null.
   */
  getLyricsFromDom?: () => string | null
  /**
   * Extract the platform-specific song ID from the current page (URL / DOM).
   * Used by the background to perform a direct lyric API fetch.
   */
  getSongId?: () => string | null
  /**
   * Build the full lyric API URL for a given song ID.
   * The background fetches this URL directly (no CORS, cookies included via
   * `credentials:'include'`). Only implement when the endpoint is public and
   * requires no per-request signing.
   */
  buildLyricApiUrl?: (id: string) => string
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function msTitle(): string | null {
  return navigator.mediaSession?.metadata?.title || null
}
function msArtist(): string | null {
  return navigator.mediaSession?.metadata?.artist || null
}
function msArtwork(): string | null {
  return navigator.mediaSession?.metadata?.artwork?.[0]?.src || null
}
function qs<T extends HTMLElement>(selector: string): T | null {
  return document.querySelector<T>(selector)
}

/** Decode a UTF-8 base64 string to a JS string (for QQ Music lyric fields). */
function decodeUtf8Base64(b64: string): string {
  try {
    return new TextDecoder('utf-8').decode(base64ToUint8(b64))
  } catch {
    return ''
  }
}

// ─── Platform adapters ────────────────────────────────────────────────────────

export const PLATFORMS: PlatformAdapter[] = [
  // ── 网易云音乐 ──────────────────────────────────────────────────────────────
  {
    name: '网易云音乐',
    matches: (h) => h.includes('music.163.com'),
    getTitle: () =>
      msTitle() ??
      // New player bar selectors (2024+ React-based player)
      qs<HTMLElement>('.g-btmbar .info .txt .name, .g-btmbar .info .text .name')?.textContent?.trim() ??
      // Fallback selectors for various layout versions
      qs<HTMLElement>('.head .name, .now-play .name, [class*="playBar"] [class*="name"]')?.textContent?.trim() ??
      // Broadest fallback: any .name inside a player-like container
      qs<HTMLElement>('.m-playbar .name, .m-songsinfo .name')?.textContent?.trim() ??
      null,
    getArtist: () =>
      msArtist() ??
      qs<HTMLElement>('.g-btmbar .info .txt .by, .g-btmbar .info .text .by')?.textContent?.trim() ??
      qs<HTMLElement>('.des.s-fc4 a, .des a, [class*="playBar"] [class*="singer"], .m-playbar .by a')?.textContent?.trim() ??
      null,
    getArtwork: () =>
      msArtwork() ??
      qs<HTMLImageElement>('.g-btmbar .wrap-img img, .j-albimg img, .album img')?.src ??
      null,
    audioUrlPatterns: [/music\.126\.net.*\.(mp3|m4a|flac)/i, /m\d+\.music\.126\.net/i],

    parseLyric(url, body) {
      // Endpoint examples:
      //   https://music.163.com/weapi/song/lyric?...
      //   https://music.163.com/api/song/lyric?...
      if (!/song\/lyric/i.test(url)) return null
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = JSON.parse(body) as any
        const lrc: string = data?.lrc?.lyric ?? ''
        if (!lrc) return null
        const tlyric: string = data?.tlyric?.lyric ?? ''
        return { lrc, tlyric: tlyric || undefined }
      } catch {
        return null
      }
    },

    getLyricsFromDom() {
      // 网易云歌词容器（备用，通常走 API）
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>('.lyric-main p, .lyric p, [class*="lyric"] p'),
      )
        .map((el) => el.textContent?.trim())
        .filter(Boolean)
      return lines.length ? lines.join('\n') : null
    },

    getSongId() {
      // 1. Current page URL: /song?id=123 or /#/song?id=123
      const combined = location.search + location.hash
      const fromUrl = combined.match(/[?&]id=(\d+)/)
      if (fromUrl) return fromUrl[1]
      // 2. Any <a> in the page that contains "song?id=" (player link)
      const link = document.querySelector<HTMLAnchorElement>('a[href*="song?id="]')
      const fromLink = link?.href?.match(/song\?id=(\d+)/)
      if (fromLink) return fromLink[1]
      return null
    },

    buildLyricApiUrl(id) {
      // Public endpoint, no login required.  Returns {lrc:{lyric}, tlyric:{lyric}}.
      return `https://music.163.com/api/song/lyric?id=${id}&lv=-1&kv=-1&tv=-1`
    },
  },

  // ── QQ音乐 ──────────────────────────────────────────────────────────────────
  {
    name: 'QQ音乐',
    matches: (h) => h.includes('y.qq.com') || h.includes('c.y.qq.com'),
    getTitle: () =>
      msTitle() ??
      qs<HTMLElement>(
        '.player_music_name, .data__name_txt, .song_name, [class*="songname"]',
      )?.textContent?.trim() ??
      null,
    getArtist: () =>
      msArtist() ??
      qs<HTMLElement>(
        '.player_music_singer a, [class*="singerName"], [class*="singer_name"]',
      )?.textContent?.trim() ??
      null,
    getArtwork: () =>
      msArtwork() ??
      qs<HTMLImageElement>('.player_pic img, [class*="playerCover"] img')?.src ??
      null,
    audioUrlPatterns: [
      /\.qqmusic\.cn.*\.(mp3|m4a|flac|ogg)/i,
      /ws\.stream\.qqmusic\.qq\.com/i,
      /isure\.stream\.qqmusic\.qq\.com/i,
    ],

    parseLyric(url, body) {
      // Endpoint examples:
      //   https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?...
      if (!/fcg_query_lyric/i.test(url)) return null
      try {
        // Strip JSONP wrapper: MusicJsonCallback({...}) or MusicJsonCallbacksonginfo({...})
        let json = body.trim()
        const start = json.indexOf('{')
        const end = json.lastIndexOf('}')
        if (start === -1 || end === -1) return null
        json = json.slice(start, end + 1)

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = JSON.parse(json) as any

        // `lyric` and `trans` are UTF-8 base64 encoded
        const lyricB64: string = data?.lyric ?? ''
        const transB64: string = data?.trans ?? ''
        if (!lyricB64) return null

        const lrc = decodeUtf8Base64(lyricB64)
        const tlyric = transB64 ? decodeUtf8Base64(transB64) : undefined
        return { lrc, tlyric: tlyric || undefined }
      } catch {
        return null
      }
    },

    getLyricsFromDom() {
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[class*="lyric"] li, [class*="Lyric"] li, .lyric__item',
        ),
      )
        .map((el) => el.textContent?.trim())
        .filter(Boolean)
      return lines.length ? lines.join('\n') : null
    },

    getSongId() {
      // QQ Music song mid appears in the URL path or query
      const pathMatch = location.pathname.match(/\/songDetail\/([A-Za-z0-9]+)/)
      if (pathMatch) return pathMatch[1]
      const queryMatch = (location.search + location.hash).match(/[?&]songmid=([A-Za-z0-9]+)/)
      if (queryMatch) return queryMatch[1]
      return null
    },
    // buildLyricApiUrl not implemented: QQ's endpoint requires per-request signing
  },

  // ── 汽水音乐 ────────────────────────────────────────────────────────────────
  {
    name: '汽水音乐',
    // music.douyin.com/qishui/... is the share-link host; qishui.douyin.com is the main app host
    matches: (h) => h.includes('qishui.douyin.com') || h.includes('music.douyin.com'),
    getTitle: () =>
      msTitle() ??
      qs<HTMLElement>('[class*="songName"], [class*="song-name"], [class*="title"]')
        ?.textContent?.trim() ??
      null,
    getArtist: () =>
      msArtist() ??
      qs<HTMLElement>('[class*="artistName"], [class*="artist-name"]')
        ?.textContent?.trim() ??
      null,
    getArtwork: () =>
      msArtwork() ??
      qs<HTMLImageElement>('[class*="cover"] img, [class*="albumCover"] img')?.src ??
      null,
    audioUrlPatterns: [
      /lf.*douyin.*\.(mp3|m4a|flac)/i,
      /lf-music-qishui/i,
      /\.(mp3|m4a|flac)(\?|$)/i,
    ],

    getSongId() {
      // track_id is the canonical song identifier on 汽水 share/track pages
      const m = (location.search + location.hash).match(/[?&]track_id=(\d+)/)
      return m?.[1] ?? null
    },

    parseLyric(_url, body) {
      // Quick pre-check: skip obviously non-lyric bodies
      if (!/lyric|lrc|krc|sentences|startMs/i.test(body)) return null
      try {
        return findLyricInJson(JSON.parse(body))
      } catch {
        return null
      }
    },

    getLyricsFromDom() {
      // ── Layer A: SSR-injected JSON blobs (highest quality, has timestamps) ──
      // ByteDance web apps typically embed page state in <script> tags.
      // Selector covers common patterns: RENDER_DATA (URL-encoded), __NUXT_DATA__,
      // __INITIAL_STATE__ (JSON), and generic application/json scripts.
      const candidates = Array.from(
        document.querySelectorAll<HTMLScriptElement>(
          'script[type="application/json"], script#RENDER_DATA, ' +
          'script#__INITIAL_STATE__, script[data-nuxt-data]',
        ),
      )
      for (const el of candidates) {
        const raw = el.textContent?.trim()
        if (!raw) continue
        try {
          // RENDER_DATA is percent-encoded; application/json is plain
          const text = raw.startsWith('%') ? decodeURIComponent(raw) : raw
          const result = findLyricInJson(JSON.parse(text))
          if (result?.lrc) return buildBilingualLrc(result.lrc, result.tlyric)
        } catch { /* not parseable */ }
      }

      // Also scan any application/json scripts that mention lyric data
      // (limit to bodies that look lyric-related to avoid expensive parsing)
      const jsonScripts = Array.from(
        document.querySelectorAll<HTMLScriptElement>('script[type="application/json"]'),
      )
      for (const el of jsonScripts) {
        const raw = el.textContent?.trim()
        if (!raw || !/lyric|lrc|sentences/i.test(raw)) continue
        try {
          const result = findLyricInJson(JSON.parse(raw))
          if (result?.lrc) return buildBilingualLrc(result.lrc, result.tlyric)
        } catch { /* ignore */ }
      }

      // ── Layer B: visible lyric DOM fallback (no timestamps, best-effort) ──
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[class*="lyric"] p, [class*="lyric"] span, [class*="Lyric"] p',
        ),
      )
        .map((el) => el.textContent?.trim())
        .filter(Boolean) as string[]
      return lines.length ? lines.join('\n') : null
    },
  },

  // ── 抖音 (音乐播放) ─────────────────────────────────────────────────────────
  {
    name: '抖音',
    // Exclude music.douyin.com (汽水音乐 share pages) which already matched above
    matches: (h) => h.includes('douyin.com') && !h.includes('qishui') && !h.includes('music.douyin.com'),
    getTitle: () =>
      msTitle() ??
      qs<HTMLElement>(
        '[data-e2e="video-music-title"], [class*="musicTitle"], .music-title',
      )?.textContent?.trim() ??
      null,
    getArtist: () =>
      msArtist() ??
      qs<HTMLElement>(
        '[data-e2e="video-author"], [class*="authorName"], .author-name',
      )?.textContent?.trim() ??
      null,
    getArtwork: () =>
      msArtwork() ??
      qs<HTMLImageElement>('[class*="albumCover"] img, .music-cover img')?.src ??
      null,
    audioUrlPatterns: [/v\d+\.douyinvod\.com/i, /aweme.*\.(mp3|m4a)/i],

    getLyricsFromDom() {
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[class*="lyric"] p, [class*="LyricLine"], [class*="lyric-line"]',
        ),
      )
        .map((el) => el.textContent?.trim())
        .filter(Boolean)
      return lines.length ? lines.join('\n') : null
    },
  },
]

/** Universal fallback — uses mediaSession then document.title */
export const FALLBACK_ADAPTER: PlatformAdapter = {
  name: '音乐播放',
  matches: () => true,
  getTitle: () => msTitle() ?? (document.title.replace(/[-|–|—].*$/, '').trim() || null),
  getArtist: () => msArtist(),
  getArtwork: () => msArtwork(),
  audioUrlPatterns: [/\.(mp3|m4a|flac|ogg|wav|aac|webm|opus)(\?|#|$)/i],
}

export function getAdapter(hostname: string): PlatformAdapter {
  return PLATFORMS.find((p) => p.matches(hostname)) ?? FALLBACK_ADAPTER
}
