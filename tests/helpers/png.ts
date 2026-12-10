import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { createImg, type Img } from '@shared/vision/image'

// minimal decoder for 8-bit, non-interlaced RGB/RGBA PNGs (enough for test fixtures)
export function readPng(path: string): Img {
  const buf = readFileSync(path)
  let pos = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat: Buffer[] = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const depth = data[8]
      const color = data[9]
      const interlace = data[12]
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6)) throw new Error('unsupported png')
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const prev = new Uint8Array(stride)
  const cur = new Uint8Array(stride)
  const img = createImg(width, height)
  for (let y = 0; y < height; y++) {
    const off = y * (stride + 1)
    const filter = raw[off]
    for (let i = 0; i < stride; i++) {
      const x = raw[off + 1 + i]
      const a = i >= channels ? cur[i - channels] : 0
      const b = prev[i]
      const c = i >= channels ? prev[i - channels] : 0
      let v: number
      switch (filter) {
        case 0: v = x; break
        case 1: v = x + a; break
        case 2: v = x + b; break
        case 3: v = x + ((a + b) >> 1); break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a)
          const pb = Math.abs(p - b)
          const pc = Math.abs(p - c)
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
          break
        }
        default: throw new Error(`bad filter ${filter}`)
      }
      cur[i] = v & 255
    }
    for (let px = 0; px < width; px++) {
      const o = (y * width + px) * 4
      img.data[o] = cur[px * channels]
      img.data[o + 1] = cur[px * channels + 1]
      img.data[o + 2] = cur[px * channels + 2]
      img.data[o + 3] = 255
    }
    prev.set(cur)
  }
  return img
}
