/** RGBA image, row-major, 4 bytes per pixel (same layout as canvas ImageData). */
export interface Img {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

export function createImg(width: number, height: number): Img {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

/** Box-filter downscale by an integer factor. */
export function downscale(img: Img, factor: number): Img {
  if (factor <= 1) return img
  const w = Math.floor(img.width / factor)
  const h = Math.floor(img.height / factor)
  const out = createImg(w, h)
  const n = factor * factor
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let dy = 0; dy < factor; dy++) {
        let i = ((y * factor + dy) * img.width + x * factor) * 4
        for (let dx = 0; dx < factor; dx++, i += 4) {
          r += img.data[i]
          g += img.data[i + 1]
          b += img.data[i + 2]
        }
      }
      const o = (y * w + x) * 4
      out.data[o] = r / n
      out.data[o + 1] = g / n
      out.data[o + 2] = b / n
      out.data[o + 3] = 255
    }
  }
  return out
}

/**
 * Resamples a square region of `img` to `size`×`size` by area averaging.
 * Region coordinates may be fractional.
 */
export function cropResample(img: Img, x: number, y: number, side: number, size: number): Img {
  const out = createImg(size, size)
  const scale = side / size
  for (let ty = 0; ty < size; ty++) {
    const sy0 = y + ty * scale
    const sy1 = sy0 + scale
    const y0 = Math.max(0, Math.floor(sy0))
    const y1 = Math.min(img.height, Math.max(y0 + 1, Math.ceil(sy1)))
    for (let tx = 0; tx < size; tx++) {
      const sx0 = x + tx * scale
      const sx1 = sx0 + scale
      const x0 = Math.max(0, Math.floor(sx0))
      const x1 = Math.min(img.width, Math.max(x0 + 1, Math.ceil(sx1)))
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * img.width + x0) * 4
        for (let xx = x0; xx < x1; xx++, i += 4) {
          r += img.data[i]
          g += img.data[i + 1]
          b += img.data[i + 2]
          n++
        }
      }
      const o = (ty * size + tx) * 4
      if (n) {
        out.data[o] = r / n
        out.data[o + 1] = g / n
        out.data[o + 2] = b / n
      }
      out.data[o + 3] = 255
    }
  }
  return out
}

/** Small grayscale signature used to tell whether the board changed between frames. */
export function signature(img: Img, cells = 32): Uint8Array {
  const out = new Uint8Array(cells * cells)
  const sx = img.width / cells
  const sy = img.height / cells
  for (let cy = 0; cy < cells; cy++) {
    for (let cx = 0; cx < cells; cx++) {
      const x0 = Math.floor(cx * sx)
      const y0 = Math.floor(cy * sy)
      const x1 = Math.max(x0 + 1, Math.floor((cx + 1) * sx))
      const y1 = Math.max(y0 + 1, Math.floor((cy + 1) * sy))
      let s = 0
      let n = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * img.width + x) * 4
          s += img.data[i] * 0.299 + img.data[i + 1] * 0.587 + img.data[i + 2] * 0.114
          n++
        }
      }
      out[cy * cells + cx] = s / n
    }
  }
  return out
}

/** Mean absolute difference between two signatures, 0-255. */
export function signatureDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return 255
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
  return s / a.length
}

/** Largest single-cell change between signatures; catches one piece moving. */
export function signatureMaxDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return 255
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]))
  return m
}
