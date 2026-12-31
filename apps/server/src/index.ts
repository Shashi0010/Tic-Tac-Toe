import { createServer } from 'node:http'
import { routes } from './monitoring/http'
import { Metrics, inconsistent, serverVersion } from './monitoring/metrics'
import { Server, Socket } from 'socket.io'
import { createClient } from 'redis'
import { ActionSchema, Action, Reply, Mark } from '@tic-tac-toe/shared'
import {
  create,
  newCode,
  Match,
  play,
  presence,
  seat,
  empty,
} from './RoomManager'

import { capture, PlayerEvents, RoomEvents } from './analytics'
const product = capture ? new RoomEvents(capture) : undefined
const origins = (
  process.env.WEB_ORIGINS ||
  'http://localhost:5173,http://127.0.0.1:5173,https://xomatch.vercel.app,https://tic-tac-toe-web-ybv5.vercel.app'
)
  .split(',')
  .map((o) => o.trim())
const metrics = new Metrics()
const http = createServer(
  routes({
    metrics,
    origins,
    ready: (): boolean =>
      http.listening && io.engine !== undefined && (!redis || redis.isReady),
    active: () => ({
      rooms: rooms.size,
      sockets: io.sockets.sockets.size,
      paused: Array.from(rooms.values()).filter(
        (m) => m.room.phase === 'paused',
      ).length,
    }),
  }),
)
const io: Server = new Server(http, {
  cors: { origin: origins },
  allowRequest: (req, done) =>
    done(null, !req.headers.origin || origins.includes(req.headers.origin)),
  maxHttpBufferSize: 4096,
})
const redis = process.env.REDIS_URL
  ? createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true })
  : null
redis?.on('error', () => {
  metrics.record({ kind: 'storage_unavailable' })
  console.error('Room storage unavailable')
})
if (metrics.enabled) {
  setInterval(() => metrics.flush(), 60000).unref()
  process.on('uncaughtExceptionMonitor', (_err, origin) => {
    metrics.record({ kind: 'process_exception' })
    console.error(JSON.stringify({ kind: 'process_exception', origin }))
  })
}
const rooms = new Map<string, Match>()
const key = (code: string) => 'ttt:v2:' + code
const gone: Reply = {
  error: 'This room has closed or expired.',
  reason: 'gone',
}
const offline: Reply = {
  error: 'Room storage is temporarily unavailable. Please retry.',
  reason: 'offline',
}
const attempts = new Map<string, { until: number; count: number }>()

// Serialize transitions per room, including persistence. One game server owns live sockets.
const queues = new Map<string, Promise<void>>()
function serialize(code: string, task: () => Promise<void>) {
  const next = (queues.get(code) ?? Promise.resolve()).then(task).catch(() => {
    metrics.record({ kind: 'cleanup_exception' })
    console.error('Room transition failed')
  })
  queues.set(code, next)
  void next.then(() => {
    if (queues.get(code) === next) queues.delete(code)
  })
}
async function load(code: string): Promise<Match | undefined> {
  const local = rooms.get(code)
  if (local) return structuredClone(local)
  const raw = await redis?.get(key(code))
  if (!raw) return
  const m: Match = JSON.parse(raw)
  // A freshly started process cannot inherit another process's sockets.
  m.sockets = {}
  const expires = m.room.expiresAt
  presence(m)
  if (expires) m.room.expiresAt = expires
  return m
}
async function persist(m: Match) {
  const ttl = m.room.expiresAt
    ? Math.max(1, m.room.expiresAt - Date.now())
    : Math.max(empty, 120000)
  await redis?.set(
    key(m.room.code),
    JSON.stringify({ room: m.room, tokens: m.tokens }),
    { PX: ttl },
  )
}
async function publish(m: Match, event: string) {
  const { room } = m
  room.revision++
  if (metrics.enabled && inconsistent(room))
    metrics.record({ kind: 'state_inconsistent' })
  await persist(m)
  rooms.set(room.code, m)
  product?.record(room, event)
  for (const id of Object.values(m.sockets)) io.to(id).emit('state', room)
  if (process.env.GAME_LOG === '1')
    console.info(
      JSON.stringify({
        event,
        round: room.round,
        revision: room.revision,
        phase: room.phase,
        time: Date.now(),
      }),
    )
}
async function close(m: Match, reason = 'expired') {
  await redis?.del(key(m.room.code))
  rooms.delete(m.room.code)
  product?.record(m.room, reason)
  for (const id of Object.values(m.sockets)) {
    const socket = io.sockets.sockets.get(id)
    if (socket) {
      delete socket.data.code
      socket.emit('closed', gone.error)
    }
  }
}
function disconnected(m: Match) {
  let changed = false
  for (const p of m.room.players) {
    const id = m.sockets[p.mark]
    if (id && !io.sockets.sockets.has(id)) {
      delete m.sockets[p.mark]
      changed = true
    }
  }
  if (changed) presence(m)
  return changed
}
async function processAction(
  socket: Socket,
  code: string,
  a: Action,
): Promise<Reply> {
  let m = await load(code)
  if (m?.room.expiresAt && m.room.expiresAt <= Date.now()) {
    metrics.record({ kind: 'room_expired' })
    await close(m)
    return gone
  }
  if (a.type === 'create') {
    if (m) return { error: 'Please create the room again.' }
    m = create(code)
  }
  if (!m) return gone
  const { room } = m
  if (a.type === 'create' || a.type === 'join' || a.type === 'resume') {
    let you: Mark
    let old: string | undefined
    if (a.type === 'resume') {
      const player = room.players.find((p) => m.tokens[p.mark] === a.token)
      if (!player)
        return { error: 'This seat could not be restored.', reason: 'gone' }
      you = player.mark
      old = m.sockets[you]
      if (
        old &&
        old !== socket.id &&
        io.sockets.sockets.has(old) &&
        !a.takeover
      )
        return { error: 'This game is open in another tab.', reason: 'busy' }
    } else {
      if (room.players.length >= 2) return { error: 'Both places are taken.' }
      you = a.type === 'create' ? 'X' : 'O'
      seat(m, you, a.name)
    }
    m.sockets[you] = socket.id
    presence(m)
    await publish(m, a.type)
    socket.data.code = code
    if (old && old !== socket.id) {
      const previous = io.sockets.sockets.get(old)
      if (previous) {
        delete previous.data.code
        previous.emit('replaced')
      }
    }
    return { room, you, token: m.tokens[you] }
  }
  const you = room.players.find((p) => m.sockets[p.mark] === socket.id)?.mark
  if (!you) return gone
  if (a.type === 'leave') {
    await close(m, 'leave')
    return {}
  }
  if (disconnected(m)) await publish(m, 'disconnect')
  if (a.type === 'sync') return { room, you, token: m.tokens[you] }
  const error = play(room, you, a)
  if (error) return { room, error }
  await publish(m, a.type)
  return { room }
}
function cleanup(code: string, refresh = false) {
  serialize(code, async () => {
    const m = rooms.get(code)
    if (!m) return
    if (m.room.expiresAt && Date.now() >= m.room.expiresAt) {
      metrics.record({ kind: 'room_expired' })
      await close(m)
      return
    }
    const copy = structuredClone(m)
    if (disconnected(copy)) await publish(copy, 'disconnect')
    else if (refresh && redis) await persist(copy)
  })
}
let tick = 0
setInterval(() => {
  tick++
  for (const code of rooms.keys()) cleanup(code, tick % 30 === 0)
  for (const [ip, limit] of attempts)
    if (Date.now() >= limit.until) attempts.delete(ip)
}, 1000).unref()
io.on('connection', (socket) => {
  socket.emit('protocol', serverVersion.protocolVersion)
  const player = capture ? new PlayerEvents(capture) : undefined
  if (player) {
    socket.on('analytics_identity', (value) => player.identify(value))
    socket.on('analytics_signal', (value) => player.signal(value))
  }
  let pending = false
  socket.on('action', (payload: unknown, ack: (reply: Reply) => void) => {
    if (typeof ack !== 'function') return
    const parsed = ActionSchema.safeParse(payload)
    if (!parsed.success) {
      metrics.record({ kind: 'validation_rejected' })
      return ack({ error: 'Check the name or six-character room code.' })
    }
    const a = parsed.data
    const entry = a.type === 'create' || a.type === 'join' ? a.type : undefined
    if (entry) player?.send('room_' + entry + '_attempted')
    const respond = (reply: Reply) => {
      if (entry) {
        if (reply.error)
          player?.send('room_' + entry + '_failed', {
            reason: reply.reason || 'rejected',
          })
        else player?.send('player_room_entered', { method: entry })
      }
      if (a.type === 'resume')
        player?.send(
          reply.error ? 'player_recovery_failed' : 'player_recovered',
          { reason: reply.reason || (reply.error ? 'rejected' : 'success') },
        )
      if (a.type === 'move' && !reply.error) player?.moved()
      ack(reply)
    }
    if (pending) return respond({ error: 'Still processing your last action.' })
    const entering =
      a.type === 'create' || a.type === 'join' || a.type === 'resume'
    if (entering && socket.data.code)
      return respond({ error: 'Already in a game.' })
    if (a.type === 'create' || a.type === 'join') {
      const ip = socket.handshake.address
      const limit = attempts.get(ip) ?? { until: Date.now() + 60000, count: 0 }
      attempts.set(ip, limit)
      if (++limit.count > 60)
        return respond({ error: 'Too many attempts. Try again in a minute.' })
    }
    const code =
      a.type === 'create' ? newCode() : 'code' in a ? a.code : socket.data.code
    if (!code) return respond(gone)
    pending = true
    serialize(code, async () => {
      try {
        const reply = await processAction(socket, code, a)
        metrics.record({
          kind: reply.error ? `${a.type}_rejected` : `${a.type}_ok`,
        })
        if (reply.error && process.env.GAME_LOG === '1')
          console.info(
            JSON.stringify({
              event: a.type,
              outcome: 'rejected',
              time: Date.now(),
            }),
          )
        respond(reply)
      } catch {
        metrics.record({ kind: 'server_exception' })
        respond(offline)
      } finally {
        pending = false
        if (!socket.connected) cleanup(code)
      }
    })
  })
  socket.on('disconnect', () => {
    metrics.record({ kind: 'socket_disconnect' })
    if (socket.data.code) cleanup(socket.data.code)
  })
})
async function start() {
  await redis?.connect()
  http.listen(Number(process.env.PORT ?? 3001), () => {
    const address = http.address()
    if (address && typeof address !== 'string')
      console.log('Server running on port ' + address.port)
  })
}
void start()
