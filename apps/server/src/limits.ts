import type { Action } from '@tic-tac-toe/shared'

export function setting(key: string, fallback: number, max: number) {
  const raw = process.env[key]
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new Error('Invalid setting: ' + key)
  return value
}
export const maxRooms = setting('MAX_ROOMS', 200, 10000)
export const maxConnections = setting('MAX_CONNECTIONS', 600, 30000)
export const waitingMs = setting('WAITING_MS', 1800000, 86400000)

// Allow a brief burst, then refill steadily. No per-client timers.
export class Bucket {
  private last = Date.now()
  private remaining: number
  constructor(
    private burst: number,
    private perMinute: number,
  ) {
    this.remaining = burst
  }
  take(now = Date.now()) {
    this.remaining = Math.min(
      this.burst,
      this.remaining + (Math.max(0, now - this.last) * this.perMinute) / 60000,
    )
    this.last = Math.max(now, this.last)
    if (this.remaining < 1) return false
    this.remaining--
    return true
  }
}

// Use the immediate peer only. A hosting proxy may represent many players.
// Cap key cardinality and share a fallback bucket when the table fills.
export class Peers {
  private entries = new Map<string, { bucket: Bucket; last: number }>()
  private overflow: Bucket
  constructor(
    private rate: number,
    private limit = 2048,
  ) {
    this.overflow = new Bucket(rate, rate)
  }
  take(peer: string, now = Date.now()) {
    let entry = this.entries.get(peer)
    if (!entry) {
      if (this.entries.size >= this.limit) return this.overflow.take(now)
      entry = { bucket: new Bucket(this.rate, this.rate), last: now }
      this.entries.set(peer, entry)
    }
    entry.last = now
    return entry.bucket.take(now)
  }
  prune(now = Date.now()) {
    for (const [key, e] of this.entries)
      if (now - e.last >= 60000) this.entries.delete(key)
  }
  get size() {
    return this.entries.size
  }
}

export function socketLimits() {
  return {
    packets: new Bucket(90, 600),
    create: new Bucket(5, 10),
    join: new Bucket(10, 30),
    resume: new Bucket(12, 30),
    move: new Bucket(24, 240),
    rematch: new Bucket(8, 60),
    sync: new Bucket(10, 30),
    leave: new Bucket(5, 15),
    invalid: new Bucket(10, 15),
    telemetry: new Bucket(15, 30),
  } satisfies Record<
    Action['type'] | 'invalid' | 'telemetry' | 'packets',
    Bucket
  >
}
