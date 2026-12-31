const { test } = require('node:test')
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const { io } = require('socket.io-client')
const { Bucket, Peers, setting } = require('../apps/server/dist/limits')
const { ActionSchema } = require('@tic-tac-toe/shared')
const origin = 'http://localhost:5173'
const secret = 'test-private-metrics-'.repeat(2)
async function fixture(t, options = {}) {
  const child = fork('apps/server/dist/index.js', [], {
    silent: true,
    env: {
      ...process.env,
      PORT: '0',
      REDIS_URL: '',
      WEB_ORIGINS: origin,
      MONITORING_ENABLED: '1',
      MONITORING_EXPORT: '0',
      MONITORING_TOKEN: secret,
      PRODUCT_ANALYTICS_ENABLED: '0',
      ...options,
    },
  })
  t.after(() => child.kill())
  const [out] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server exited')
    }),
  ])
  const url = 'http://127.0.0.1:' + String(out).match(/port (\d+)/)[1]
  function client(from = origin) {
    const s = io(url, {
      forceNew: true,
      transports: ['websocket'],
      extraHeaders: { Origin: from },
      reconnection: false,
      timeout: 3000,
    })
    t.after(() => s.disconnect())
    s.act = (type, fields = {}) =>
      s.timeout(4000).emitWithAck('action', { type, ...fields })
    return s
  }
  const stats = async () =>
    (
      await fetch(url + '/metrics', {
        headers: { Authorization: 'Bearer ' + secret },
      })
    ).json()
  return { client, url, stats }
}
test('bounded peer tracking, separate clients, deterministic refill and invalid config', () => {
  const now = Date.now() + 100
  const b = new Bucket(2, 60)
  assert.ok(b.take(now) && b.take(now))
  assert.equal(b.take(now + 999), false)
  assert.ok(b.take(now + 1000))
  const p = new Peers(1, 2)
  assert.ok(p.take('a', now) && p.take('b', now))
  assert.ok(!p.take('a', now))
  assert.ok(p.take('c', now) && !p.take('d', now))
  assert.equal(p.size, 2)
  p.prune(now + 60001)
  assert.equal(p.size, 0)
  process.env.TEST_BAD_LIMIT = '0'
  assert.throws(() => setting('TEST_BAD_LIMIT', 1, 100))
  delete process.env.TEST_BAD_LIMIT
})
test('strict actions reject unknown fields, controls and invalid round inputs', () => {
  for (const a of [
    { type: 'create', name: 'a\u0000b' },
    { type: 'create', name: '\u202eTest' },
    { type: 'sync', extra: true },
    { type: 'rematch', round: 0 },
  ]) {
    assert.equal(ActionSchema.safeParse(a).success, false)
  }
  assert.ok(ActionSchema.safeParse({ type: 'create', name: '李 🐱' }).success)
})
test(
  'one room slot, concurrent requests, recovery at capacity and explicit cleanup',
  { timeout: 20000 },
  async (t) => {
    const { client, stats } = await fixture(t, { MAX_ROOMS: '1' })
    const clients = [client(), client()]
    const results = await Promise.all(
      clients.map((s) => s.act('create', { name: 'A' })),
    )
    assert.equal(results.filter((r) => r.room).length, 1)
    const i = results.findIndex((r) => r.room)
    const host = clients[i],
      guest = clients[1 - i],
      {
        room: { code },
        token,
      } = results[i]
    assert.equal(results[1 - i].reason, 'capacity')
    assert.equal(
      (await guest.act('join', { name: 'B', code })).room.phase,
      'active',
    )
    const replacement = client()
    assert.equal(
      (await replacement.act('resume', { code, token, takeover: true })).you,
      'X',
    )
    for (const type of ['leave', 'sync', 'rematch', 'move']) {
      const args =
        type === 'move'
          ? { revision: 3, cell: 0, round: 1 }
          : type === 'rematch'
            ? { round: 1 }
            : {}
      assert.ok((await host.act(type, args)).error)
    }
    assert.equal((await guest.act('sync')).room.players.length, 2)
    await replacement.act('leave')
    assert.equal((await host.act('resume', { code, token })).reason, 'gone')
    const data = await stats()
    assert.equal(data.active.rooms, 0)
    assert.equal(data.counts.capacity_rejected, 1)
    assert.ok(data.counts.access_denied >= 4)
    assert.ok(data.active.residentMiB > 0)
    assert.ok((await host.act('create', { name: 'New' })).room)
  },
)
test(
  'waiting timeout is not extended by sync, active games survive',
  { timeout: 15000 },
  async (t) => {
    const { client, stats } = await fixture(t, { WAITING_MS: '1500' })
    const host = client(),
      guest = client(),
      waiting = client()
    const { room } = await host.act('create', { name: 'Host' })
    await guest.act('join', { name: 'Guest', code: room.code })
    const closed = once(waiting, 'closed')
    await waiting.act('create', { name: 'Waiting' })
    assert.equal((await stats()).active.waiting, 1)
    await waiting.act('sync')
    await closed
    assert.equal((await stats()).active.waiting, 0)
    assert.equal((await host.act('sync')).room.phase, 'active')
  },
)
test(
  'limits are independent by socket and action on a shared network',
  { timeout: 15000 },
  async (t) => {
    const { client, stats } = await fixture(t)
    const a = client(),
      b = client()
    const { room } = await a.act('create', { name: 'X' })
    const joined = await b.act('join', { name: 'O', code: room.code })
    let reply
    for (let i = 0; i < 13; i++) reply = await a.act('sync')
    assert.equal(reply.reason, 'limited')
    assert.ok((await b.act('sync')).room)
    assert.equal(
      (
        await a.act('move', {
          cell: 0,
          round: 1,
          revision: joined.room.revision,
        })
      ).room.board[0],
      'X',
    )
    assert.ok((await stats()).counts.rate_limited > 0)
    assert.deepEqual(await a.act('leave'), {})
  },
)
test(
  'origin, connection cap and dashboard response protections',
  { timeout: 15000 },
  async (t) => {
    const { url, client, stats } = await fixture(t, { MAX_CONNECTIONS: '1' })
    await once(client('https://unrelated.example'), 'connect_error')
    const a = client()
    await once(a, 'connect')
    await once(client(), 'connect_error')
    assert.equal((await stats()).counts.connection_limited, 1)
    const r = await fetch(url + '/monitoring')
    const policy = r.headers.get('content-security-policy')
    const html = await r.text()
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)[1]
    assert.ok(html.includes('<script nonce="' + nonce + '">'))
    assert.ok(!policy.includes('unsafe-inline') && !html.includes(secret))
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    assert.equal((await fetch(url + '/metrics')).status, 401)
    assert.equal((await stats()).counts.metrics_denied, 1)
    const second = await fetch(url + '/monitoring')
    assert.ok(!second.headers.get('content-security-policy').includes(nonce))
  },
)

test(
  'repeated room cycles free all slots and keep health data private',
  { timeout: 30000 },
  async (t) => {
    const { client, stats } = await fixture(t, { MAX_ROOMS: '1' })
    for (let i = 0; i < 20; i++) {
      const s = client()
      const { room } = await s.act('create', { name: 'Local test' })
      assert.equal(room.phase, 'waiting')
      assert.deepEqual(await s.act('leave'), {})
      s.disconnect()
    }
    const result = await stats()
    assert.equal(result.active.rooms, 0)
    assert.equal(result.active.waiting, 0)
    assert.equal(result.counts.leave_ok, 20)
    assert.ok(!JSON.stringify(result).includes('Local test'))
  },
)
