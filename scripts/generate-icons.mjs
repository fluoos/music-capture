/**
 * scripts/generate-icons.mjs
 *
 * Zero-dependency PNG icon generator using only Node.js built-ins.
 * Draws a double music note (♫ style) on an indigo rounded rectangle.
 *
 * Usage: node scripts/generate-icons.mjs
 * Called automatically by `npm run dev` and `npm run build` via pre* hooks.
 */

import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')

// ─── CRC-32 ───────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = (c >>> 8) ^ CRC_TABLE[(c ^ b) & 0xff]
  return (c ^ 0xffffffff) >>> 0
}

// ─── PNG encoding ─────────────────────────────────────────────────────────────

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.allocUnsafe(4)
  lenBuf.writeUInt32BE(data.length)
  const combined = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.allocUnsafe(4)
  crcBuf.writeUInt32BE(crc32(combined))
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

/**
 * Encode a width×height RGBA pixel array as a PNG buffer.
 * @param {Uint8Array} pixels - RGBA flat array, length = width * height * 4
 */
function encodePNG(pixels, width, height) {
  // Build filtered scanlines (filter type 0 = None for each row)
  const stride = width * 4
  const filtered = Buffer.allocUnsafe((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (stride + 1)
    filtered[rowOffset] = 0 // filter: None
    pixels.copy(filtered, rowOffset + 1, y * stride, (y + 1) * stride)
  }

  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8   // bit depth
  ihdr[9] = 6   // color type: RGBA
  ihdr[10] = 0  // compression
  ihdr[11] = 0  // filter
  ihdr[12] = 0  // interlace

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), // PNG signature
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(filtered, { level: 9 })),
    pngChunk('IEND', Buffer.allocUnsafe(0)),
  ])
}

// ─── Drawing primitives ───────────────────────────────────────────────────────

function makeCanvas(size) {
  const pixels = Buffer.alloc(size * size * 4, 0) // transparent

  function set(x, y, r, g, b, a = 255) {
    x = Math.round(x); y = Math.round(y)
    if (x < 0 || x >= size || y < 0 || y >= size) return
    const i = (y * size + x) * 4
    // Simple alpha compositing
    const srcA = a / 255
    const dstA = pixels[i + 3] / 255
    const outA = srcA + dstA * (1 - srcA)
    if (outA === 0) return
    pixels[i]     = Math.round((r * srcA + pixels[i]     * dstA * (1 - srcA)) / outA)
    pixels[i + 1] = Math.round((g * srcA + pixels[i + 1] * dstA * (1 - srcA)) / outA)
    pixels[i + 2] = Math.round((b * srcA + pixels[i + 2] * dstA * (1 - srcA)) / outA)
    pixels[i + 3] = Math.round(outA * 255)
  }

  function fillCircleAA(cx, cy, r, R, G, B) {
    for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
      for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
        const alpha = Math.max(0, Math.min(1, r - d + 0.7))
        if (alpha > 0) set(x, y, R, G, B, Math.round(alpha * 255))
      }
    }
  }

  function fillEllipseAA(cx, cy, rx, ry, angle, R, G, B) {
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const pad = Math.max(rx, ry) + 1
    for (let y = Math.floor(cy - pad); y <= Math.ceil(cy + pad); y++) {
      for (let x = Math.floor(cx - pad); x <= Math.ceil(cx + pad); x++) {
        // Rotate point into ellipse space
        const lx = (x - cx) * cos + (y - cy) * sin
        const ly = -(x - cx) * sin + (y - cy) * cos
        const d = Math.sqrt((lx / rx) ** 2 + (ly / ry) ** 2)
        const alpha = Math.max(0, Math.min(1, 1 - d + 0.5 / Math.min(rx, ry)))
        if (alpha > 0) set(x, y, R, G, B, Math.round(alpha * 255))
      }
    }
  }

  function fillRect(x0, y0, x1, y1, R, G, B) {
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++)
      for (let x = Math.floor(x0); x <= Math.ceil(x1); x++)
        set(x, y, R, G, B)
  }

  function fillRoundedRect(x0, y0, x1, y1, r, R, G, B) {
    for (let y = Math.floor(y0 - 1); y <= Math.ceil(y1 + 1); y++) {
      for (let x = Math.floor(x0 - 1); x <= Math.ceil(x1 + 1); x++) {
        const near = [
          [x0 + r, y0 + r],
          [x1 - r, y0 + r],
          [x0 + r, y1 - r],
          [x1 - r, y1 - r],
        ]
        let dist = -Infinity
        if (x >= x0 + r && x <= x1 - r) {
          dist = r - Math.max(y0 - y, y - y1, 0)
        } else if (y >= y0 + r && y <= y1 - r) {
          dist = r - Math.max(x0 - x, x - x1, 0)
        } else {
          for (const [cx, cy] of near) {
            const d = r - Math.sqrt((x - cx) ** 2 + (y - cy) ** 2)
            if (d > dist) dist = d
          }
        }
        const alpha = Math.max(0, Math.min(1, dist + 0.5))
        if (alpha > 0) set(x, y, R, G, B, Math.round(alpha * 255))
      }
    }
  }

  return { pixels, set, fillCircleAA, fillEllipseAA, fillRect, fillRoundedRect }
}

// ─── Icon design at 128×128 ───────────────────────────────────────────────────

function drawIcon(size) {
  const s = size / 128 // scale factor
  const cv = makeCanvas(size)
  const { fillRoundedRect, fillEllipseAA, fillRect } = cv

  // Background: indigo rounded rect
  const margin = Math.round(4 * s)
  const radius = Math.round(26 * s)
  fillRoundedRect(margin, margin, size - margin - 1, size - margin - 1, radius, 99, 102, 241)

  // ─ Draw double eighth notes ─────────────────────────────────────────────
  const W = 255, G = 255, B_W = 255

  // Note heads (tilted ellipses)
  const rx = 11 * s, ry = 7.5 * s, tilt = -0.4
  fillEllipseAA(38 * s, 88 * s, rx, ry, tilt, W, G, B_W)
  fillEllipseAA(74 * s, 77 * s, rx, ry, tilt, W, G, B_W)

  // Stems (vertical bars)
  const sw = Math.max(2, Math.round(4.5 * s)) // stem width
  fillRect(48 * s, 26 * s, 48 * s + sw, 88 * s, W, G, B_W)
  fillRect(84 * s, 14 * s, 84 * s + sw, 77 * s, W, G, B_W)

  // Beam connecting tops of stems (diagonal)
  const bh = Math.max(2, Math.round(6 * s)) // beam height
  const x0 = 48 * s, y0 = 26 * s
  const x1 = 84 * s + sw, y1 = 14 * s
  for (let x = x0; x <= x1; x++) {
    const t = (x - x0) / (x1 - x0)
    const yBase = y0 + t * (y1 - y0)
    fillRect(x, yBase, x, yBase + bh, W, G, B_W)
  }

  return cv.pixels
}

// ─── Scale with bilinear interpolation ───────────────────────────────────────

function scaleDown(src, srcSize, dstSize) {
  const dst = Buffer.alloc(dstSize * dstSize * 4)
  const scale = srcSize / dstSize

  for (let dy = 0; dy < dstSize; dy++) {
    for (let dx = 0; dx < dstSize; dx++) {
      const sx = dx * scale, sy = dy * scale
      const x0 = Math.floor(sx), y0 = Math.floor(sy)
      const x1 = Math.min(x0 + 1, srcSize - 1)
      const y1 = Math.min(y0 + 1, srcSize - 1)
      const fx = sx - x0, fy = sy - y0

      for (let c = 0; c < 4; c++) {
        const tl = src[(y0 * srcSize + x0) * 4 + c]
        const tr = src[(y0 * srcSize + x1) * 4 + c]
        const bl = src[(y1 * srcSize + x0) * 4 + c]
        const br = src[(y1 * srcSize + x1) * 4 + c]
        dst[(dy * dstSize + dx) * 4 + c] = Math.round(
          tl * (1 - fx) * (1 - fy) +
          tr * fx * (1 - fy) +
          bl * (1 - fx) * fy +
          br * fx * fy,
        )
      }
    }
  }
  return dst
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const outDir = resolve(ROOT, 'public/icons')
mkdirSync(outDir, { recursive: true })

// Draw master at 128×128
const master = drawIcon(128)

for (const size of [16, 32, 48, 128]) {
  const pixels = size === 128 ? master : scaleDown(master, 128, size)
  const png = encodePNG(pixels, size, size)
  const dest = resolve(outDir, `icon${size}.png`)
  writeFileSync(dest, png)
  console.log(`  ✓ icon${size}.png (${png.length} bytes)`)
}

console.log('Icons generated →', outDir)
