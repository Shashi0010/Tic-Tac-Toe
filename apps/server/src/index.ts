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

import { capture, PlayerEvents, RoomEvents, productStats } from './analytics'
import {
  maxConnections,
  maxRooms,
  waitingMs,
  Peers,
  socketLimits,
} from './limits'
const product = capture ? new RoomEvents(capture) : undefined
const origins = (
  process.env.WEB_ORIGINS ??
  (process.env.RENDER_SERVICE_ID
    ? 'https://xomatch.vercel.app,https://tic-tac-toe-web-ybv5.vercel.app'
    : 'http://localhost:5173,http://127.0.0.1:5173')
)
  .split(',')
  .map((o) => o.trim())
if (origins.some((o) => !/^https?:\/\//.test(o) || new URL(o).origin !== o))
  throw new Error('Invalid WEB_ORIGINS')
const peers = {
  create: new Peers(60),
  join: new Peers(120),
  resume: new Peers(180),
  connect: new Peers(300),
}
const occupied = new Set<string>()
const metrics = new Metrics()
const http = createServer(
  routes({
    metrics,
    origins,
    ready: (): boolean =>
      http.listening && io.engine !== undefined && (!redis || redis.isReady),
    active: () => ({
      rooms: rooms.size,
      waiting: Array.from(rooms.values()).filter(
        (m) => m.room.phase === 'waiting',
      ).length,
      residentMiB: Math.round(process.memoryUsage.rss() / 1048576),
      product: { ...productStats },
      sockets: io.sockets.sockets.size,
      paused: Array.from(rooms.values()).filter(
        (m) => m.room.phase === 'paused',
      ).length,
    }),
  }),
)
http.maxConnections = maxConnections + 64
const io: Server = new Server(http, {
  cors: { origin: origins },
  serveClient: false,
  transports: ['websocket'],
  allowRequest: (req, done) => {
    if (req.headers.origin && !origins.includes(req.headers.origin))
      return done(null, false)
    if (
      io.engine.clientsCount >= maxConnections ||
      !peers.connect.take(req.socket.remoteAddress ?? '')
    ) {
      metrics.record({ kind: 'connection_limited' })
      return done(null, false)
    }
    done(null, true)
  },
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
const limited: Reply = {
  reason: 'limited',
  error: 'Please wait a few seconds and try again.',
}
const capacity: Reply = {
  reason: 'capacity',
  error: 'The server is busy. Please try again shortly.',
}
function expired(m: Match) {
  const deadline =
    m.room.expiresAt ?? (m.room.phase === 'waiting' ? m.waitUntil : undefined)
  return deadline !== undefined && deadline <= Date.now()
}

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
  if (room.phase === 'waiting') m.waitUntil = Date.now() + waitingMs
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
  if (m && expired(m)) {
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
      if (!player) {
        metrics.record({ kind: 'access_denied' })
        return gone
      }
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
    // Reserve before awaiting persistence so concurrent creates cannot overbook.
    if (!rooms.has(code)) {
      if (rooms.size + occupied.size >= maxRooms) {
        metrics.record({ kind: 'capacity_rejected' })
        return capacity
      }
      occupied.add(code)
    }
    m.sockets[you] = socket.id
    presence(m)
    try {
      await publish(m, a.type)
    } finally {
      occupied.delete(code)
    }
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
  if (!you) {
    metrics.record({ kind: 'access_denied' })
    return gone
  }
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
    if (expired(m)) {
      metrics.record({ kind: 'room_expired' })
      await close(m)
      return
    }
    if (Object.values(m.sockets).every((id) => io.sockets.sockets.has(id))) {
      if (refresh && redis) await persist(m)
      return
    }
    const copy = structuredClone(m)
    if (disconnected(copy)) await publish(copy, 'disconnect')
  })
}
let tick = 0
setInterval(() => {
  tick++
  for (const code of rooms.keys())
    if (!queues.has(code)) cleanup(code, tick % 30 === 0)
  if (tick % 30 === 0) for (const peer of Object.values(peers)) peer.prune()
}, 1000).unref()
io.on('connection', (socket) => {
  socket.emit('protocol', serverVersion.protocolVersion)
  const limits = socketLimits()
  // Bound validation work even for malformed or unknown packets.
  socket.use((_packet, next) => {
    if (limits.packets.take()) return next()
    metrics.record({ kind: 'rate_limited' })
    // Close transport so normal reconnection can restore the saved seat.
    socket.conn.close()
  })
  function admit(kind: keyof typeof limits) {
    if (limits[kind].take()) return true
    metrics.record({ kind: 'rate_limited' })
    return false
  }
  const player = capture ? new PlayerEvents(capture) : undefined
  if (player) {
    socket.on('analytics_identity', (value) => {
      if (value === null || admit('telemetry')) player.identify(value)
      else player.identify(null)
    })
    socket.on('analytics_signal', (value) => {
      if (admit('telemetry')) player.signal(value)
    })
  }
  let pending = false
  socket.on('action', (payload: unknown, ack: (reply: Reply) => void) => {
    if (typeof ack !== 'function') return
    if (pending) return ack({ error: 'Still processing your last action.' })
    const parsed = ActionSchema.safeParse(payload)
    if (!parsed.success) {
      if (!admit('invalid')) return ack(limited)
      metrics.record({ kind: 'validation_rejected' })
      return ack({ error: 'Check the name or six-character room code.' })
    }
    const a = parsed.data
    if (!admit(a.type)) return ack(limited)
    if (
      (a.type === 'create' || a.type === 'join' || a.type === 'resume') &&
      !peers[a.type].take(socket.handshake.address)
    ) {
      metrics.record({ kind: 'rate_limited' })
      return ack(limited)
    }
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

    const entering =
      a.type === 'create' || a.type === 'join' || a.type === 'resume'
    if (entering && socket.data.code)
      return respond({ error: 'Already in a game.' })

    const code =
      a.type === 'create' ? newCode() : 'code' in a ? a.code : socket.data.code
    if (!code) {
      metrics.record({ kind: 'access_denied' })
      return respond(gone)
    }
    pending = true
    serialize(code, async () => {
      try {
        if (!socket.connected) return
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
