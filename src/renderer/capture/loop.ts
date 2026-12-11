import { findBoard, type BoardRect } from '@shared/vision/detect'
import { signature, signatureMaxDiff, type Img } from '@shared/vision/image'
import {
  SQ,
  boardColors,
  boardFeatures,
  sameColors,
  bottomColor,
  deserializeTemplates,
  guessBottom,
  learnTemplates,
  looksLikeStart,
  orientPenalty,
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
  }, 5000)
  // keep repainting so the stream keeps producing frames
  window.setInterval(draw, 50)
  return c.captureStream(20)
}

/**
 * True if `b` is the locked board moved by about one or two whole squares at the same size.
 * A real board doesn't jump by exactly a square; the grid finder matching one file or rank
 * off does (a dragged piece or a popup can hide an edge). Read that way, every square shows
 * its neighbor and the game looks like a different one.
 */
function slipped(lock: BoardRect, b: BoardRect): boolean {
  if (Math.abs(b.size - lock.size) > lock.size * 0.03) return false
  const sq = lock.size / 8
  const steps = (d: number) => {
    const n = Math.round(Math.abs(d) / sq)
    return n >= 1 && n <= 2 && Math.abs(Math.abs(d) - n * sq) < sq * 0.15 ? n : Math.abs(d) < sq * 0.15 ? 0 : -1
  }
  const sx = steps(b.x - lock.x)
  const sy = steps(b.y - lock.y)
  return sx >= 0 && sy >= 0 && sx + sy > 0
}
/** A slip this many checks in a row (about 1.5 s apart) is a real move of the board after all. */
const SLIP_CHECKS = 4

/** A board more covered than this by our own windows is ours, not the game's. */
const MASKED_MAX = 0.5
/** How long the last good board keeps a much smaller one from taking over. */
const MAIN_MEMORY_MS = 20_000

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
  /** The last board that read well, and when. A much smaller board doesn't replace it right away. */
  private main: { rect: BoardRect; at: number } | null = null
  private bottom: 'w' | 'b' | null = null
  private lastSig: Uint8Array | null = null
  private last: CaptureReport | null = null
  private lastChange = 0
  private lastCheck = 0
  private misses = 0
  /** Checks in a row that found the board a whole square or two away from the lock. */
  private slips = 0
  private lastTemplatesSent = 0
  /** Square colors of the locked board, to tell whether it's still there when detection misses. */
  private lockColors: ReturnType<typeof boardColors> | null = null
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
    this.main = null
    this.unlock()
  }

  private unlock(): void {
    this.lock = null
    this.slips = 0
    this.lockColors = null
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
      let found = (this.lock && this.refine(this.lock, fw, fh)) || this.detect(fw, fh)
      if (found && !this.acceptable(found, fw, fh, now)) {
        found = null
        // a board under our own windows (the tactic or panel board) is never the game
        if (this.lock && this.maskedShare(this.lock, fw, fh) > MASKED_MAX) this.unlock()
      }
      if (found && this.lock && slipped(this.lock, found) && ++this.slips < SLIP_CHECKS) {
        // the grid matched a square or two off: keep reading where the board was
        found = this.lock
      } else if (found && this.lock && !slipped(this.lock, found)) this.slips = 0
      if (found) {
        this.misses = 0
        const l = this.lock
        if (!l || Math.abs(l.x - found.x) > 2 || Math.abs(l.y - found.y) > 2 || Math.abs(l.size - found.size) > 3) {
          this.slips = 0
          this.lock = found
          this.lastSig = null
          this.lockColors = null
        }
      } else if (this.lock && this.stillThere(this.lock)) {
        // A dragged piece, an arrow or a popup can hide the grid lines for a while.
        // The squares are still where they were, so keep reading them.
        this.misses = 0
      } else if (++this.misses >= 2 || !this.lock) {
        this.unlock()
      }
    }

    if (!this.lock) {
      this.send.report({ board: null, frameWidth: fw, frameHeight: fh, placement: null, confidence: 0, penalty: null, bottom: null, hasTemplates: !!this.templates })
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

    const hidden = this.hiddenOnBoard(this.lock, fw, fh)
    this.lockColors ??= boardColors(img, hidden)
    const feats = boardFeatures(img, hidden)
    // learn piece looks only from the game's board: templates from another board read the real one as empty
    if (looksLikeStart(feats) && this.mayLearn(this.lock, fw, fh, now)) {
      this.bottom = bottomColor(feats)
      this.templates = learnTemplates(feats, this.bottom)
      if (now - this.lastTemplatesSent > 10000) {
        this.lastTemplatesSent = now
        this.send.templates(serializeTemplates(this.templates))
      }
    }

    let placement: string | null = null
    let confidence = 0
    let penalty: Float32Array | null = null
    if (this.templates) {
      const r = readBoard(feats, this.templates)
      this.bottom ??= guessBottom(r.screen)
      placement = toPlacement(r.screen, this.bottom)
      penalty = orientPenalty(r.penalty, this.bottom)
      confidence = r.confidence
      // a poor reading may mean the board moved; look again on the next frame
      if (confidence < 0.1) this.lastCheck = 0
      if (confidence >= 0.5) this.main = { rect: this.lock, at: now }
    }
    this.last = {
      board: { x, y, size },
      frameWidth: fw,
      frameHeight: fh,
      placement,
      confidence,
      penalty,
      bottom: this.bottom,
      hasTemplates: !!this.templates
    }
    this.send.report(this.last)
    return 100
  }

  /** Not from a board partly under our windows, or one smaller than the board we were just reading. */
  private mayLearn(b: BoardRect, fw: number, fh: number, now: number): boolean {
    // the grade badge and hint squares sit on the board and cover a few percent
    if (this.maskedShare(b, fw, fh) > 0.15) return false
    const main = this.main
    return !main || now - main.at > MAIN_MEMORY_MS || b.size >= main.rect.size * 0.85
  }

  /**
   * Whether a board found on screen can be followed. Not one that sits mostly under our
   * own windows, and not one much smaller than the board we were just reading (a
   * preview or an animated board on the page), unless that board has been gone a while.
   */
  private acceptable(b: BoardRect, fw: number, fh: number, now: number): boolean {
    if (this.maskedShare(b, fw, fh) > MASKED_MAX) return false
    const main = this.main
    if (main && now - main.at < MAIN_MEMORY_MS && b.size < main.rect.size * 0.6) return false
    return true
  }

  /** How much of a board (frame pixels) our own windows cover, from 0 to 1. */
  private maskedShare(b: BoardRect, fw: number, fh: number): number {
    if (!this.masks.length) return 0
    const kx = fw / this.display.width
    const ky = fh / this.display.height
    let covered = 0
    for (const m of this.masks) {
      const w = Math.min(b.x + b.size, (m.x + m.width) * kx) - Math.max(b.x, m.x * kx)
      const h = Math.min(b.y + b.size, (m.y + m.height) * ky) - Math.max(b.y, m.y * ky)
      if (w > 0 && h > 0) covered += w * h
    }
    return Math.min(1, covered / (b.size * b.size))
  }

  /** True if the board image at `lock` still has the square colors it had when locked. */
  private stillThere(lock: BoardRect): boolean {
    if (!this.lockColors) return false
    this.board.ctx.drawImage(this.video, lock.x, lock.y, lock.size, lock.size, 0, 0, BOARD_PX, BOARD_PX)
    const img = grab(this.board.ctx, BOARD_PX, BOARD_PX)
    return sameColors(boardColors(img, this.hiddenOnBoard(lock, this.video.videoWidth, this.video.videoHeight)), this.lockColors)
  }

  /**
   * Pixels of the normalised board image that our own windows (bar, panel, grade
   * badge) cover. They are left out when reading pieces, so a bar dragged over the
   * top rank can't turn into pieces.
   */
  private hiddenOnBoard(lock: BoardRect, fw: number, fh: number): Uint8Array | undefined {
    if (!this.masks.length) return undefined
    const kx = fw / this.display.width
    const ky = fh / this.display.height
    const k = BOARD_PX / lock.size
    let out: Uint8Array | undefined
    for (const m of this.masks) {
      const x0 = Math.max(0, Math.floor((m.x * kx - lock.x) * k))
      const y0 = Math.max(0, Math.floor((m.y * ky - lock.y) * k))
      const x1 = Math.min(BOARD_PX, Math.ceil(((m.x + m.width) * kx - lock.x) * k))
      const y1 = Math.min(BOARD_PX, Math.ceil(((m.y + m.height) * ky - lock.y) * k))
      if (x1 <= x0 || y1 <= y0) continue
      out ??= new Uint8Array(BOARD_PX * BOARD_PX)
      for (let y = y0; y < y1; y++) out.fill(1, y * BOARD_PX + x0, y * BOARD_PX + x1)
    }
    return out
  }

  /** Searches a downscaled frame, then refines the board edges at full resolution. */
  private detect(fw: number, fh: number): BoardRect | null {
    const f = Math.max(1, Math.max(fw, fh) / SEARCH_SIDE)
    const w = Math.round(fw / f)
    const h = Math.round(fh / f)
    const small = canvas(w, h)
    small.ctx.drawImage(this.video, 0, 0, w, h)
    // blank out our own bar and panel so the panel's mini board is never picked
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
