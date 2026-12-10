import { appendFileSync, renameSync, statSync } from 'node:fs'

const MAX_BYTES = 512 * 1024

/**
 * A short text log of watch states, board readings and moves, kept in the data
 * folder so a game that wasn't followed can be looked into afterwards. Holds no
 * images. When it passes 512 KB it moves to live.log.1 and starts again.
 */
export class LiveLog {
  private bytes = 0

  constructor(
    private file: string,
    private echo = false
  ) {
    try {
      this.bytes = statSync(file).size
    } catch {
      this.bytes = 0
    }
  }

  line(...parts: unknown[]): void {
    const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')
    if (this.echo) console.log(text)
    const row = `${new Date().toISOString()} ${text}\n`
    try {
      if (this.bytes + row.length > MAX_BYTES) {
        renameSync(this.file, `${this.file}.1`)
        this.bytes = 0
      }
      appendFileSync(this.file, row)
      this.bytes += row.length
    } catch {
      // a log that can't be written is not worth stopping for
    }
  }
}
