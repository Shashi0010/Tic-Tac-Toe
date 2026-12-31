import type { Action, Diagnostic, Reply, Room } from '@tic-tac-toe/shared'
import release from '../../../../packages/shared/src/release.json'

export const endpoint =
  import.meta.env.VITE_SERVER_URL ||
  (import.meta.env.PROD
    ? 'https://tic-tac-toe-server-3dd0.onrender.com'
    : 'http://localhost:3001')
const enabled =
  import.meta.env.VITE_MONITORING_ENABLED === '1' &&
  !navigator.doNotTrack?.startsWith('1') &&
  !Reflect.get(navigator, 'globalPrivacyControl')
let budget = 60,
  deadline = Date.now() + 60000,
  inFlight = 0
export function report(signal: Diagnostic) {
  if (!enabled || inFlight >= 4) return
  if (Date.now() > deadline) {
    budget = 60
    deadline = Date.now() + 60000
  }
  if (budget-- <= 0) return
  inFlight++
  queueMicrotask(async () => {
    try {
      const agent = navigator.userAgent
      const browser = /Firefox/.test(agent)
        ? 'firefox'
        : /Chrome|Chromium/.test(agent)
          ? 'chromium'
          : /Safari/.test(agent)
            ? 'safari'
            : 'other'
      await fetch(endpoint + '/diagnostics', {
        method: 'POST',
        body: JSON.stringify({
          ...signal,
          device: innerWidth < 768 ? 'mobile' : 'desktop',
          browser,
        }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        keepalive: true,
      })
    } catch {
      /* Never turn a failed report into another error. */
    } finally {
      inFlight--
    }
  })
}
export function installErrorReporting() {
  if (!enabled) return
  const error = () => report({ kind: 'browser_exception' })
  const rejection = () => report({ kind: 'promise_rejection' })
  window.addEventListener('error', error)
  window.addEventListener('unhandledrejection', rejection)
  import.meta.hot?.dispose(() => {
    window.removeEventListener('error', error)
    window.removeEventListener('unhandledrejection', rejection)
  })
}
const elapsed = (start: number) =>
  Math.min(300000, Math.max(0, Math.round(performance.now() - start)))
const successful = {
  create: 'create_ack',
  join: 'join_ack',
  move: 'move_ack',
  rematch: 'rematch_ack',
} as const
export function observeSocket() {
  let started = performance.now(),
    connected = false,
    failing = false
  let previous: Pick<Room, 'revision' | 'round'> | undefined
  let unresolved: 'rematch' | 'move' | undefined
  let stalled = false
  let restoring: number | undefined
  function reset() {
    unresolved = undefined
    stalled = false
    previous = undefined
    restoring = undefined
  }
  return {
    reset,
    protocol(version: number) {
      if (version !== release.protocolVersion)
        report({ kind: 'protocol_mismatch' })
    },
    connected() {
      // A deliberate socket restart during navigation is not a network outage.
      if (!connected || failing)
        report({
          kind: connected ? 'reconnect' : 'initial_connect',
          ms: elapsed(started),
        })
      connected = true
      failing = false
    },
    navigating() {
      // Discard an interrupted attempt when leaving or restoring a cached page.
      failing = false
      started = performance.now()
    },
    interrupted(isError: boolean) {
      if (!failing) {
        if (connected) started = performance.now()
        report({ kind: isError ? 'connect_failed' : 'disconnect' })
      }
      failing = true
    },
    state(next: Room) {
      if (previous && previous.revision > next.revision)
        report({ kind: 'stale_state' })
      else previous = { revision: next.revision, round: next.round }
    },
    begin(action: Action) {
      const start = performance.now()
      if (action.type === 'resume') restoring ??= start
      return (timeout: boolean, reply?: Reply) => {
        if (reply?.reason === 'limited' || reply?.reason === 'capacity') return
        const round = previous?.round
        const context: Partial<Diagnostic> = {
          action: action.type,
          round: !round
            ? undefined
            : round === 1
              ? '1'
              : round <= 3
                ? '2-3'
                : round <= 10
                  ? '4-10'
                  : '11+',
        }
        const ms = elapsed(start)
        if (timeout) report({ ...context, kind: 'action_timeout', ms })
        if (action.type === 'resume') {
          const kind =
            reply?.reason === 'busy'
              ? 'seat_busy'
              : reply?.reason === 'gone'
                ? 'restore_unavailable'
                : timeout || reply?.error || !reply?.you
                  ? 'restore_failed'
                  : 'restore_ok'
          report({ ...context, kind, ms: elapsed(restoring ?? start) })
          if (kind !== 'seat_busy' && kind !== 'restore_failed')
            restoring = undefined
        } else if (
          action.type in successful &&
          !timeout &&
          reply &&
          !reply.error &&
          action.type !== 'sync' &&
          action.type !== 'leave'
        ) {
          report({ ...context, kind: successful[action.type], ms })
        }
        if (
          (action.type === 'move' || action.type === 'rematch') &&
          (timeout || reply?.reason === 'offline')
        )
          unresolved = action.type
        if (action.type === 'sync' || action.type === 'resume') {
          if (!timeout && reply?.room && !reply.error) {
            if (unresolved) report({ ...context, kind: 'sync_recovered' })
            unresolved = undefined
            stalled = false
          } else if (action.type === 'sync' && reply?.reason !== 'gone') {
            report({ ...context, kind: 'sync_failed', ms })
            if (unresolved && !stalled) {
              report({
                ...context,
                kind: 'suspected_game_stall',
                action: unresolved,
              })
              stalled = true
            }
          }
        }
      }
    },
  }
}
