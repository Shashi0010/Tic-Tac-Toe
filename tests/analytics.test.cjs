const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  exporter,
  productStats,
  PlayerEvents,
  RoomEvents,
} = require('../apps/server/dist/analytics')
const {
  create,
  seat,
  presence,
  play,
} = require('../apps/server/dist/RoomManager')

test('room funnel counts rounds once and keeps resumes distinct from rematches', () => {
  const events = []
  const timeline = new RoomEvents((entity, id, event, fields) =>
    events.push({ entity, id, event, ...fields }),
  )
  const match = create('ABC234')
  const { room } = match
  let time = 0
  const record = (action) => timeline.record(room, action, (time += 100))
  seat(match, 'X', 'PrivateName')
  match.sockets.X = 'socketX'
  presence(match)
  record('create')
  delete match.sockets.X
  presence(match)
  record('disconnect')
  seat(match, 'O', 'AnotherName')
  match.sockets.O = 'socketO'
  presence(match)
  record('join')
  match.sockets.X = 'socketX'
  presence(match)
  record('resume')
  for (const cell of [0, 3, 1, 4, 2]) {
    assert.equal(
      play(room, room.turn, {
        type: 'move',
        round: 1,
        revision: room.revision,
        cell,
      }),
      undefined,
    )
    record('move')
  }
  record('resume')
  play(room, 'X', { type: 'rematch', round: 1 })
  record('rematch')
  record('expired')
  record('leave')
  assert.deepEqual(
    events.map((e) => e.event),
    [
      'room_created',
      'room_paused',
      'room_resumed',
      'room_activated',
      'round_started',
      'round_first_move',
      'round_completed',
      'rematch_started',
      'round_started',
      'room_closed',
    ],
  )
  assert.equal(events[6].outcome, 'X')
  assert.equal(events[6].moves, 5)
  assert.equal(events[6].duration_ms, 500)
  assert.equal(events[7].delay_ms, 200)
  assert.equal(events[9].completed, 1)
  assert.equal(new Set(events.map((e) => e.id)).size, 1)
  assert.doesNotMatch(JSON.stringify(events), /ABC234|Name|socket|board|token/)
})
test('only opted-in, allowlisted player signals and first accepted activity per connection day', (t) => {
  const events = []
  const p = new PlayerEvents((...args) => events.push(args))
  const identity = {
    browser: 'a'.repeat(32),
    visit: 'b'.repeat(32),
    device: 'mobile',
  }
  p.signal('app_visited')
  p.identify({ ...identity, code: 'ABC234' })
  p.moved()
  p.identify(identity)
  p.signal('room_created')
  p.signal({ event: 'invite_shared', code: 'ABC234' })
  p.signal('invite_shared')
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.UTC(2026, 0, 1, 23, 59, 59),
  })
  p.moved()
  p.moved()
  t.mock.timers.tick(2000)
  p.moved()
  p.identify(null)
  p.signal('app_visited')
  assert.deepEqual(
    events.map((e) => e[2]),
    ['invite_shared', 'player_activated', 'player_activated'],
  )
})
test('PostHog export uses anonymous profiles, bounded bursts and nonblocking delivery', async (t) => {
  const sent = []
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://us.i.posthog.com/i/v0/e/')
    sent.push(JSON.parse(opts.body))
    return { ok: true }
  })
  const send = exporter('fake-token')
  for (let i = 0; i < 200; i++) send('room', 'unique', 'room_created', {})
  assert.equal(sent.length, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 64)
  assert.equal(sent[0].distinct_id, 'room-unique')
  assert.equal(sent[0].properties.$process_person_profile, false)
  assert.equal(sent[0].properties.$geoip_disable, true)
  for (let i = 0; i < 200; i++) send('room', 'unique', 'room_created', {})
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 100)
  assert.equal(productStats.dropped, 300)
})

test(
  'live socket game exports only accepted milestones and honors withdrawal',
  { timeout: 10000 },
  async (t) => {
    const { fork } = require('node:child_process')
    const { once } = require('node:events')
    const { io } = require('socket.io-client')
    const api = fork('apps/server/dist/index.js', [], {
      silent: true,
      execArgv: ['--require', require.resolve('./mock-posthog.cjs')],
      env: {
        ...process.env,
        PORT: '0',
        REDIS_URL: '',
        RENDER_SERVICE_ID: 'mock',
        RENDER_GIT_BRANCH: 'master',
        MONITORING_EXPORT: '0',
        PRODUCT_ANALYTICS_ENABLED: '1',
        POSTHOG_PROJECT_TOKEN: 'fake',
      },
    })
    t.after(() => api.kill())
    const events = []
    api.on('message', (e) => events.push(e))
    const [data] = await once(api.stdout, 'data')
    const url = 'http://127.0.0.1:' + String(data).match(/port (\d+)/)[1]
    const client = () => {
      const s = io(url, { transports: ['websocket'], reconnection: false })
      t.after(() => s.disconnect())
      s.act = (action) => s.timeout(2000).emitWithAck('action', action)
      return s
    }
    const a = client(),
      b = client()
    a.emit('analytics_identity', {
      browser: 'c'.repeat(32),
      visit: 'b'.repeat(32),
      device: 'desktop',
    })
    a.emit('analytics_signal', 'app_visited')
    const first = await a.act({ type: 'create', name: 'PrivateA' })
    const code = first.room.code
    let { room } = await b.act({ type: 'join', name: 'PrivateB', code })
    const move = (s, cell) =>
      s.act({ type: 'move', round: 1, revision: room.revision, cell })
    assert.ok((await move(b, 0)).error)
    for (const [i, cell] of [0, 3, 1, 4, 2].entries())
      room = (await move(i % 2 ? b : a, cell)).room
    a.emit('analytics_identity', null)
    a.emit('analytics_signal', 'invite_shared')
    await a.act({ type: 'rematch', round: 1 })
    await a.act({ type: 'leave' })
    while (!events.some((e) => e.event === 'room_closed'))
      await once(api, 'message')
    assert.deepEqual(
      events
        .filter((e) => e.properties.entity_type === 'player')
        .map((e) => e.event),
      [
        'app_visited',
        'room_create_attempted',
        'player_room_entered',
        'player_activated',
      ],
    )
    assert.deepEqual(
      events
        .filter((e) => e.properties.entity_type === 'room')
        .map((e) => e.event),
      [
        'room_created',
        'room_activated',
        'round_started',
        'round_first_move',
        'round_completed',
        'rematch_started',
        'round_started',
        'room_closed',
      ],
    )
    for (const value of ['PrivateA', 'PrivateB', code, first.token, 'board'])
      assert.ok(!JSON.stringify(events).includes(value))
  },
)
