const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const { io } = require('socket.io-client')
const token = 'local-test-only-'.repeat(3)
const origin = 'http://localhost:5173'
test('recovery warning needs enough eligible attempts, ignores expired seats and clears after fifteen minutes', (t) => {
  const { Metrics } = require('../apps/server/dist/monitoring/metrics')
  const enabled = process.env.MONITORING_ENABLED
  process.env.MONITORING_ENABLED = '1'
  const metrics = new Metrics()
  if (enabled === undefined) delete process.env.MONITORING_ENABLED
  else process.env.MONITORING_ENABLED = enabled
  const now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now)
  for (let i = 0; i < 17; i++) metrics.record({ kind: 'restore_ok', ms: 100 })
  metrics.record({ kind: 'restore_unavailable' })
  metrics.record({ kind: 'seat_busy' })
  for (let i = 0; i < 2; i++) metrics.record({ kind: 'restore_failed' })
  assert.equal(metrics.snapshot().recovery.alert, false)
  metrics.record({ kind: 'restore_failed' })
  assert.deepEqual(metrics.snapshot().recovery, {
    attempts: 20,
    failed: 3,
    alert: true,
  })
  assert.equal(metrics.snapshot().counts.recovery_spike, 1)
  clock.mock.mockImplementation(() => now + 900000)
  assert.equal(metrics.snapshot().recovery.alert, false)
})
async function run(t, enabled = '1') {
  const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: {
      ...process.env,
      PORT: '0',
      REDIS_URL: '',
      WEB_ORIGINS: origin,
      MONITORING_ENABLED: enabled,
      MONITORING_TOKEN: token,
      POSTHOG_PROJECT_TOKEN: '',
      RENDER_GIT_COMMIT: 'a'.repeat(40),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill())
  const [line] = await once(child.stdout, 'data')
  const url = 'http://127.0.0.1:' + String(line).match(/port (\d+)/)[1]
  const http = (path, opts = {}) =>
    fetch(url + path, { signal: AbortSignal.timeout(1800), ...opts })
  const metrics = async () =>
    (
      await http('/metrics', { headers: { authorization: 'Bearer ' + token } })
    ).json()
  return { http, metrics, url }
}
test('public probes are minimal, versioned, and never cached, even when monitoring is disabled', async (t) => {
  const { http } = await run(t, '0')
  for (const [path, body] of Object.entries({
    '/health': { status: 'healthy' },
    '/ready': { status: 'ready', socketServer: 'available' },
    '/version': {
      service: 'tic-tac-toe-server',
      version: require('../package.json').version,
      protocolVersion: 2,
      commit: 'a'.repeat(40),
    },
  })) {
    const r = await http(path)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await r.json(), body)
  }
  assert.equal((await http('/metrics')).status, 404)
  assert.equal((await http('/bad')).status, 404)
})
test('diagnostics reject arbitrary fields, origins, credentials and raw player data', async (t) => {
  const { http, metrics, url } = await run(t)
  assert.equal((await http('/metrics')).status, 401)
  const post = async (payload, from = origin) =>
    (
      await http('/diagnostics', {
        method: 'POST',
        headers: { origin: from, 'content-type': 'text/plain' },
        body: JSON.stringify(payload),
      })
    ).status
  const sample = { kind: 'move_ack', ms: 100 }
  assert.equal(await post(sample, 'https://unrelated.example'), 403)
  assert.equal(
    await post({ ...sample, name: 'PrivateName', code: 'ABCDEF' }),
    400,
  )
  assert.equal(await post({ kind: 'server_exception' }), 400)
  assert.equal(await post({ kind: 'PrivateName' }), 400)
  assert.equal(await post({ kind: 'move_ack', ms: -1 }), 400)
  assert.equal(await post({ kind: 'x'.repeat(4000) }), 413)
  assert.equal(await post(sample), 204)
  assert.equal(await post({ ...sample, ms: 700 }), 204)
  const client = io(url, { transports: ['websocket'], reconnection: false })
  t.after(() => client.disconnect())
  const seat = await client
    .timeout(4000)
    .emitWithAck('action', { type: 'create', name: 'PrivateName' })
  const data = await metrics()
  assert.equal(data.counts.move_ack, 2)
  assert.equal(data.p95.move_ack, 700)
  assert.equal(data.counts.create_ok, 1)
  assert.equal(data.active.rooms, 1)
  for (const secret of [
    'PrivateName',
    seat.token,
    seat.room.code,
    client.id,
    token,
  ])
    assert.ok(!JSON.stringify(data).includes(secret))
})
test('readiness returns 503 without affecting liveness', async (t) => {
  const { routes } = require('../apps/server/dist/monitoring/http')
  const server = require('node:http').createServer(
    routes({ ready: () => false }),
  )
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  assert.equal((await fetch(url + '/ready')).status, 503)
  assert.equal((await fetch(url + '/health')).status, 200)
})
test('release verification detects stale clients and checks real WebSocket protocol', async (t) => {
  const { verify } = require('../scripts/check-release.cjs')
  const { url } = await run(t)
  const front = require('node:http').createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        service: 'tic-tac-toe-web',
        version: require('../package.json').version,
        protocolVersion: 2,
        commit: 'a'.repeat(40),
      }),
    )
  })
  front.listen(0, '127.0.0.1')
  await once(front, 'listening')
  t.after(() => front.close())
  const web = 'http://127.0.0.1:' + front.address().port
  const server = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: {
      ...process.env,
      WEB_ORIGINS: web,
      RENDER_GIT_COMMIT: 'a'.repeat(40),
      REDIS_URL: '',
      PORT: '0',
      MONITORING_EXPORT: '0',
    },
  })
  t.after(() => server.kill())
  const api =
    'http://127.0.0.1:' +
    String((await once(server.stdout, 'data'))[0]).match(/port (\d+)/)[1]
  assert.equal((await verify(web, api, 'a'.repeat(40))).protocol, 2)
  await assert.rejects(verify(web, url, 'b'.repeat(40)), /Unexpected web/)
})
test('export is opt-in, bounded, redacted and safe during outages', async (t) => {
  const {
    Metrics,
    inconsistent,
  } = require('../apps/server/dist/monitoring/metrics')
  const room = require('../apps/server/dist/RoomManager').create('ABCDEF').room
  assert.equal(inconsistent(room), false)
  room.phase = 'active'
  assert.equal(inconsistent(room), true)
  const env = { ...process.env }
  t.after(() => {
    process.env = env
  })
  const captured = []
  t.mock.method(global, 'fetch', async (url, opts) => {
    captured.push(JSON.parse(opts.body))
    throw Error('test network outage')
  })
  Object.assign(process.env, {
    MONITORING_EXPORT: '0',
    MONITORING_ENABLED: '1',
    POSTHOG_PROJECT_TOKEN: 'test-only',
    RENDER_SERVICE_ID: 'test',
    RENDER_GIT_BRANCH: 'master',
  })
  const local = new Metrics()
  local.record({ kind: 'server_exception' })
  local.flush()
  await new Promise((r) => setImmediate(r))
  assert.equal(captured.length, 0)
  process.env.MONITORING_EXPORT = '1'
  const metrics = new Metrics()
  for (let i = 0; i < 1000; i++) metrics.record({ kind: 'server_exception' })
  metrics.flush()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(
    captured.map((x) => x.event),
    ['$exception', 'production_health'],
  )
  assert.equal(metrics.snapshot().exportFailures, 2)
  assert.equal(metrics.snapshot().recent.length, 20)
  assert.equal(metrics.snapshot().counts.server_exception, 1000)
  assert.equal(captured[0].properties.$process_person_profile, false)
  assert.ok(!JSON.stringify(metrics.snapshot()).includes('test-only'))
})
