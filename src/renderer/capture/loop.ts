import { findBoard, type BoardRect } from '@shared/vision/detect'
import { signature, signatureMaxDiff, type Img } from '@shared/vision/image'
import {
  SQ,
  boardFeatures,
  bottomColor,
  deserializeTemplates,
  guessBottom,
  learnTemplates,
  looksLikeStart,
  readBoard,
  serializeTemplates,
  toPlacement,
  type Templates
} from '@shared/vision/pieces'
import type { CaptureCommand, CaptureReport } from '@shared/ipc'

type Rect = { x: number; y: number; width: number; height: number }

/** Longest side of the frame used to search for the board. */
const SEARCH_SIDE = 1000
const BOARD_PX = SQ * 8
/** Signature change that counts as a new frame. */
const CHANGE = 10

function canvas(w: number, h: number): { c: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } {
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return { c, ctx }
}

function grab(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number): Img {
  const d = ctx.getImageData(0, 0, w, h)
  return { width: w, height: h, data: d.data }
}

/** Dev only: a video stream that shows each image in turn and then holds the last one. */
async function fakeStream(fake: NonNullable<CaptureCommand['fakeFrames']>): Promise<MediaStream> {
  const images = await Promise.all(
    fake.urls.map(
      (url) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => reject(new Error('bad fake frame'))
          img.src = url
        })
    )
  )
  const c = document.createElement('canvas')
  c.width = images[0].naturalWidth
  c.height = images[0].naturalHeight
  const ctx = c.getContext('2d')!
  let i = 0
  const draw = () => ctx.drawImage(images[Math.min(i, images.length - 1)], 0, 0)
  draw()
  // hold the first frame while capture finds the board, then advance
  window.setTimeout(() => {
    const timer = window.setInterval(() => {
      i++
      draw()
      if (i >= images.length) clearInterval(timer)
    }, fake.intervalMs)
  }, 2000)
  // keep repainting so the stream keeps producing frames
  window.setInterval(draw, 50)
  return c.captureStream(20)
}

/**
 * Reads the screen a few times a second: finds the board, reads the pieces and
 * reports a placement to main. Unchanged frames reuse the last reading.
 */
export class CaptureLoop {
  private video = document.createElement('video')
  private stream: MediaStream | null = null
  private timer: number | null = null
  private templates: Templates | null = null
  private display = { width: 1, height: 1 }
  private masks: Rect[] = []
  private lock: BoardRect | null = null
  private bottom: 'w' | 'b' | null = null
  private lastSig: Uint8Array | null = null
  private last: CaptureReport | null = null
  private lastChange = 0
  private lastCheck = 0
  private misses = 0
  private lastTemplatesSent = 0
  private board = canvas(BOARD_PX, BOARD_PX)

  constructor(private send: { report: (r: CaptureReport) => void; templates: (t: unknown) => void; error: (e: string) => void }) {
    this.video.muted = true
  }

  async command(cmd: CaptureCommand): Promise<void> {
    switch (cmd.type) {
      case 'start':
        if (cmd.templates !== undefined) this.templates = deserializeTemplates(cmd.templates)
        if (cmd.display) this.display = cmd.display
        await this.start(cmd.fakeFrames)
        break
      case 'stop':
        this.stop()
        break
      case 'relocate':
        this.unlock()
        this.bottom = null
        break
      case 'mask':
        this.masks = cmd.rects ?? []
        break
    }
  }

  private async start(fake?: CaptureCommand['fakeFrames']): Promise<void> {
    if (this.stream) return
    try {
      this.stream = fake ? await fakeStream(fake) : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false })
    } catch (e) {
      this.send.error((e as Error).message || 'Screen capture was refused.')
      return
    }
    this.stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      this.stop()
      this.send.error('Screen capture stopped.')
    })
    this.video.srcObject = this.stream
    await this.video.play()
    this.unlock()
    this.schedule(0)
  }

  private stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
    this.unlock()
  }

  private unlock(): void {
    this.lock = null
    this.lastSig = null
    this.last = null
    this.misses = 0
  }

  private schedule(ms: number): void {
    this.timer = window.setTimeout(() => {
      const next = this.tick()
      if (this.stream) this.schedule(next)
    }, ms)
  }

  /** One frame. Returns the delay before the next one. */
  private tick(): number {
    const fw = this.video.videoWidth
    const fh = this.video.videoHeight
    if (!fw || !fh) return 200
    const now = performance.now()

    if (!this.lock || now - this.lastCheck > 1500) {
      this.lastCheck = now
      // keep a board we already follow; only search the whole screen when it's gone
      const found = (this.lock && this.refine(this.lock, fw, fh)) || this.detect(fw, fh)
      if (found) {
        this.misses = 0
        const l = this.lock
        if (!l || Math.abs(l.x - found.x) > 2 || Math.abs(l.y - found.y) > 2 || Math.abs(l.size - found.size) > 3) {
          this.lock = found
          this.lastSig = null
        }
      } else if (++this.misses >= 2 || !this.lock) {
        this.unlock()
      }
    }

    if (!this.lock) {
      this.send.report({ board: null, frameWidth: fw, frameHeight: fh, placement: null, confidence: 0, bottom: null, hasTemplates: !!this.templates })
      return 500
    }

    const { x, y, size } = this.lock
    this.board.ctx.drawImage(this.video, x, y, size, size, 0, 0, BOARD_PX, BOARD_PX)
    const img = grab(this.board.ctx, BOARD_PX, BOARD_PX)
    const sig = signature(img)
    if (this.last && this.lastSig && signatureMaxDiff(sig, this.lastSig) < CHANGE) {
      this.send.report(this.last)
      return now - this.lastChange > 3000 ? 250 : 100
    }
    this.lastSig = sig
    this.lastChange = now

    const feats = boardFeatures(img)
    if (looksLikeStart(feats)) {
      this.bottom = bottomColor(feats)
      this.templates = learnTemplates(feats, this.bottom)
      if (now - this.lastTemplatesSent > 10000) {
        this.lastTemplatesSent = now
        this.send.templates(serializeTemplates(this.templates))
      }
    }

    let placement: string | null = null
    let confidence = 0
    if (this.templates) {
      const r = readBoard(feats, this.templates)
      this.bottom ??= guessBottom(r.screen)
      placement = toPlacement(r.screen, this.bottom)
      confidence = r.confidence
      // a poor reading may mean the board moved; look again on the next frame
      if (confidence < 0.1) this.lastCheck = 0
    }
    this.last = {
      board: { x, y, size },
      frameWidth: fw,
      frameHeight: fh,
      placement,
      confidence,
      bottom: this.bottom,
      hasTemplates: !!this.templates
    }
    this.send.report(this.last)
    return 100
  }

  /** Searches a downscaled frame, then refines the board edges at full resolution. */
  private detect(fw: number, fh: number): BoardRect | null {
    const f = Math.max(1, Math.max(fw, fh) / SEARCH_SIDE)
    const w = Math.round(fw / f)
    const h = Math.round(fh / f)
    const small = canvas(w, h)
    small.ctx.drawImage(this.video, 0, 0, w, h)
    // blank out our own pill and panel so the panel's mini board is never picked
    small.ctx.fillStyle = '#808080'
    const sx = w / this.display.width
    const sy = h / this.display.height
    for (const m of this.masks) small.ctx.fillRect(m.x * sx, m.y * sy, m.width * sx, m.height * sy)
    const rough = findBoard(grab(small.ctx, w, h), Math.round(Math.min(w, h) * 0.2))
    if (!rough) return null
    const scaled = { ...rough, x: rough.x * f, y: rough.y * f, size: rough.size * f }
    return this.refine(scaled, fw, fh) ?? scaled
  }

  /** Looks for the board at full resolution in a region around `near` (frame pixels). */
  private refine(near: BoardRect, fw: number, fh: number): BoardRect | null {
    const margin = near.size * 0.06
    const rx = Math.max(0, near.x - margin)
    const ry = Math.max(0, near.y - margin)
    const rs = Math.min(near.size + margin * 2, fw - rx, fh - ry)
    if (rs < 32) return null
    const k = Math.max(1, rs / 1400)
    const side = Math.round(rs / k)
    const fine = canvas(side, side)
    fine.ctx.drawImage(this.video, rx, ry, rs, rs, 0, 0, side, side)
    const exact = findBoard(grab(fine.ctx, side, side), Math.round(side * 0.7))
    if (!exact) return null
    return { ...exact, x: rx + exact.x * k, y: ry + exact.y * k, size: exact.size * k }
  }
}
