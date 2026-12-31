import { randomUUID } from 'node:crypto'
import { release, type Room } from '@tic-tac-toe/shared'
import { z } from 'zod'

export const productStats = { dropped: 0, failed: 0 }
type Fields = Record<string, string | number | boolean>
type Sink = (
  entity: 'room' | 'player',
  id: string,
  event: string,
  fields: Fields,
) => void

// 17/minute sustained, with a short burst for concurrent games.
export function exporter(token: string, region?: string): Sink {
  const host = region === 'eu' ? 'eu.i.posthog.com' : 'us.i.posthog.com'
  let last = Date.now(),
    credit = 100,
    pending = 0
  return (entity_type, id, event, fields) => {
    const now = Date.now()
    credit = Math.min(100, credit + (Math.max(0, now - last) * 17) / 60000)
    last = now
    if (credit < 1 || pending >= 64) {
      productStats.dropped++
      return
    }
    credit--
    pending++
    const body = JSON.stringify({
      api_key: token,
      distinct_id: entity_type + '-' + id,
      event,
      timestamp: new Date(now).toISOString(),
      properties: {
        ...fields,
        entity_type,
        release: release.version,
        $process_person_profile: false,
        $geoip_disable: true,
      },
    })
    queueMicrotask(async () => {
      try {
        const response = await fetch('https://' + host + '/i/v0/e/', {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
          headers: { 'content-type': 'application/json' },
          body,
        })
        await response.body?.cancel()
        if (!response.ok) productStats.failed++
      } catch {
        productStats.failed++
      } finally {
        pending--
      }
    })
  }
}

const id = z.string().regex(/^[a-f0-9]{32}$/)
const identity = z
  .object({ browser: id, visit: id, device: z.enum(['mobile', 'desktop']) })
  .strict()
const signal = z.enum([
  'app_visited',
  'invite_opened',
  'invite_code_copied',
  'invite_link_copied',
  'invite_shared',
  'resume_selected',
  'leave_selected',
])
export class PlayerEvents {
  private user?: z.infer<typeof identity>
  private day = ''
  private until = 0
  private count = 0
  constructor(private sink: Sink) {}
  identify(input: unknown) {
    const parsed = identity.safeParse(input)
    if (!parsed.success || parsed.data.browser !== this.user?.browser)
      this.day = ''
    this.user = parsed.success ? parsed.data : undefined
  }
  signal(input: unknown) {
    const parsed = signal.safeParse(input)
    if (parsed.success) this.send(parsed.data)
  }
  send(event: string, fields: Fields = {}) {
    if (!this.user) return
    const now = Date.now()
    if (now >= this.until) {
      this.until = now + 60000
      this.count = 0
    }
    if (++this.count > 30) {
      productStats.dropped++
      return
    }
    const { browser, visit, device } = this.user
    this.sink('player', browser, event, { visit, device, ...fields })
  }
  moved() {
    const today = new Date().toISOString().slice(0, 10)
    if (this.day === today || !this.user) return
    this.day = today
    this.send('player_activated')
  }
}

type Timeline = {
  id: string
  created: number
  started?: number
  finished?: number
  paused?: number
}
export class RoomEvents {
  private timelines = new Map<string, Timeline>()
  constructor(private sink: Sink) {}
  record(room: Room, action: string, now = Date.now()) {
    if (action === 'create')
      this.timelines.set(room.code, { id: randomUUID(), created: now })
    const t = this.timelines.get(room.code)
    if (!t) return
    const { round, phase, result, scores } = room
    const completed = scores.X + scores.O + scores.draw
    const send = (event: string, extra: Fields = {}) =>
      this.sink('room', t.id, event, {
        round,
        completed,
        phase,
        age_ms: now - t.created,
        ...extra,
      })
    if (action === 'leave' || action === 'expired') {
      this.timelines.delete(room.code)
      send('room_closed', {
        reason: action,
        stage: !round
          ? 'waiting'
          : result
            ? 'finished'
            : room.board.some(Boolean)
              ? 'playing'
              : 'before_move',
      })
      return
    }
    if (action === 'create') send('room_created')
    if (phase === 'paused' && t.paused === undefined) {
      t.paused = now
      send('room_paused')
    } else if (phase !== 'paused' && t.paused !== undefined) {
      send('room_resumed', { pause_ms: now - t.paused })
      delete t.paused
    }
    if (phase !== 'active') return
    if (t.started === undefined || action === 'rematch') {
      if (t.started === undefined) send('room_activated')
      else send('rematch_started', { delay_ms: now - t.finished! })
      t.started = now
      delete t.finished
      send('round_started')
    }
    if (action !== 'move') return
    const moves = room.board.filter(Boolean).length
    const duration_ms = now - t.started
    if (moves === 1) send('round_first_move', { duration_ms })
    if (result) {
      t.finished = now
      send('round_completed', { outcome: result, moves, duration_ms })
    }
  }
}

const env = process.env
export const capture =
  env.PRODUCT_ANALYTICS_ENABLED === '1' &&
  env.RENDER_SERVICE_ID &&
  env.RENDER_GIT_BRANCH === 'master' &&
  env.POSTHOG_PROJECT_TOKEN
    ? exporter(env.POSTHOG_PROJECT_TOKEN, env.POSTHOG_REGION)
    : undefined
