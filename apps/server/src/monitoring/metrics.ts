import { release, type Diagnostic, type Room } from '@tic-tac-toe/shared'

const problems = new Set([
  'render_exception',
  'browser_exception',
  'promise_rejection',
  'suspected_game_stall',
  'server_exception',
  'cleanup_exception',
  'state_inconsistent',
  'storage_unavailable',
  'protocol_mismatch',
  'process_exception',
  'recovery_spike',
])
type ServerSignal =
  | 'recovery_spike'
  | 'cleanup_exception'
  | 'server_exception'
  | 'storage_unavailable'
  | 'process_exception'
  | 'state_inconsistent'
  | 'socket_disconnect'
  | 'rate_limited'
  | 'connection_limited'
  | 'capacity_rejected'
  | 'diagnostic_limited'
  | 'metrics_denied'
  | 'access_denied'
  | 'room_expired'
  | 'validation_rejected'
  | 'move_rejected'
  | 'rematch_rejected'
  | 'create_rejected'
  | 'join_rejected'
  | 'resume_rejected'
  | 'create_ok'
  | 'join_ok'
  | 'resume_ok'
  | 'move_ok'
  | 'rematch_ok'
  | 'sync_rejected'
  | 'leave_rejected'
  | 'sync_ok'
  | 'leave_ok'
type Signal = Diagnostic | { kind: ServerSignal }
type Counts = Record<string, number>
const bump = (obj: Counts, k: string) => {
  obj[k] = (obj[k] ?? 0) + 1
}
export const serverVersion = {
  service: 'tic-tac-toe-server',
  ...release,
  commit: /^[a-f0-9]{40}$/.test(process.env.RENDER_GIT_COMMIT ?? '')
    ? process.env.RENDER_GIT_COMMIT
    : 'local',
}
export function inconsistent(room: Room) {
  const marks = room.players.map((p) => p.mark)
  return (
    new Set(marks).size !== marks.length ||
    (room.phase === 'active' &&
      (marks.length !== 2 || !marks.includes(room.turn))) ||
    (!room.result && !room.board.includes(null)) ||
    (room.result === 'draw' && room.board.includes(null)) ||
    (room.result !== null &&
      room.result !== 'draw' &&
      (room.line.length !== 3 ||
        room.line.some((i) => room.board[i] !== room.result)))
  )
}
export class Metrics {
  readonly enabled = process.env.MONITORING_ENABLED === '1'
  private counts: Counts = {}
  private minute: Counts = {}
  private samples: Record<string, number[]> = {}
  private recent: (Signal & { at: number })[] = []
  private lastSent = new Map<string, number>()
  private recovery = new Map<number, { ok: number; failed: number }>()
  private failures = 0
  private sending = 0
  private readonly startedAt = new Date().toISOString()
  private readonly token = process.env.POSTHOG_PROJECT_TOKEN
  private readonly host =
    process.env.POSTHOG_REGION === 'eu'
      ? 'https://eu.i.posthog.com'
      : 'https://us.i.posthog.com'
  private readonly exporting =
    this.enabled &&
    process.env.MONITORING_EXPORT === '1' &&
    process.env.RENDER_SERVICE_ID !== undefined &&
    process.env.RENDER_GIT_BRANCH === 'master' &&
    !!this.token
  record(signal: Signal) {
    if (!this.enabled) return
    const k = signal.kind
    bump(this.counts, k)
    bump(this.minute, k)
    if (k === 'restore_ok' || k === 'restore_failed') {
      const minute = Math.floor(Date.now() / 60000)
      const entry = this.recovery.get(minute) ?? { ok: 0, failed: 0 }
      if (k === 'restore_ok') entry.ok++
      else entry.failed++
      this.recovery.set(minute, entry)
      const { alert } = this.recoveryWindow()
      if (
        alert &&
        Date.now() - (this.lastSent.get('recovery_spike') ?? 0) >= 600000
      )
        this.record({ kind: 'recovery_spike' })
    }
    if ('ms' in signal && signal.ms !== undefined) {
      const series = (this.samples[k] ??= [])
      series.push(signal.ms)
      if (series.length > 512) series.shift()
    }
    if (!problems.has(k)) return
    this.recent.unshift({ ...signal, at: Date.now() })
    this.recent.length = Math.min(20, this.recent.length)
    const now = Date.now()
    // One sample per class every ten minutes. Never forward raw errors or stack traces.
    if (now - (this.lastSent.get(k) ?? 0) < 600000) return
    this.lastSent.set(k, now)
    const side = [
      'process_exception',
      'server_exception',
      'cleanup_exception',
      'storage_unavailable',
      'state_inconsistent',
    ].includes(k)
      ? 'server'
      : 'web'
    this.send('$exception', {
      ...signal,
      side,
      $exception_type: k,
      $exception_message: k,
      $exception_list: [
        {
          type: k,
          value: k,
          mechanism: { type: 'generic', handled: k !== 'process_exception' },
        },
      ],
    })
  }
  private p95() {
    return Object.fromEntries(
      Object.entries(this.samples).map(([k, a]) => [
        k,
        [...a].sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1],
      ]),
    )
  }
  private recoveryWindow() {
    const current = Math.floor(Date.now() / 60000)
    let ok = 0,
      failed = 0
    for (const [minute, entry] of this.recovery) {
      if (minute <= current - 15 || minute > current)
        this.recovery.delete(minute)
      else {
        ok += entry.ok
        failed += entry.failed
      }
    }
    const attempts = ok + failed
    return {
      attempts,
      failed,
      alert: attempts >= 20 && failed / attempts > 0.1,
    }
  }
  snapshot() {
    return {
      recovery: this.recoveryWindow(),
      startedAt: this.startedAt,
      version: serverVersion,
      counts: this.counts,
      p95: this.p95(),
      recent: this.recent,
      exporting: this.exporting,
      exportFailures: this.failures,
    }
  }
  flush() {
    const counts = this.minute
    this.minute = {}
    if (Object.keys(counts).length)
      this.send('production_health', { counts, p95: this.p95() })
  }
  private send(event: string, properties: object) {
    if (!this.exporting) return
    if (this.sending >= 3) {
      this.failures++
      return
    }
    this.sending++
    // Schedule after the current action. Requests are bounded and never retried.
    queueMicrotask(async () => {
      try {
        const result = await fetch(this.host + '/i/v0/e/', {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            api_key: this.token,
            distinct_id: 'tic-tac-toe-service',
            event,
            properties: {
              ...properties,
              release: release.version,
              commit: serverVersion.commit,
              $process_person_profile: false,
              $geoip_disable: true,
            },
          }),
        })
        if (!result.ok) this.failures++
        await result.body?.cancel()
      } catch {
        this.failures++
      } finally {
        this.sending--
      }
    })
  }
}
