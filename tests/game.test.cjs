const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { io } = require('socket.io-client')
let server, url
before(async () => {
  server = spawn(
    process.execPath,
    [
      '--require',
      require.resolve('./game-clock.cjs'),
      'apps/server/dist/index.js',
    ],
    {
      env: {
        ...process.env,
        PORT: '0',
        REDIS_URL: '',
        GRACE_MS: '1500',
        EMPTY_MS: '3000',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const data = await Promise.race([
    require('events').once(server.stdout, 'data'),
    require('events')
      .once(server, 'exit')
      .then(() => {
        throw Error('No server')
      }),
  ])
  url = 'http://127.0.0.1:' + String(data[0]).match(/port (\d+)/)[1]
})
after(() => server.kill())
async function client(t) {
  const s = io(url, {
    forceNew: true,
    transports: ['websocket'],
    reconnection: false,
  })
  t.after(() => s.disconnect())
  await new Promise((ok, fail) => s.on('connect', ok).on('connect_error', fail))
  s.action = (type, args = {}) =>
    s.timeout(2500).emitWithAck('action', { type, ...args })
  return s
}
async function pair(t) {
  const a = await client(t),
    b = await client(t)
  const first = await a.action('create', { name: 'Ann' })
  assert.ok(first.token)
  const { room } = await b.action('join', {
    code: first.room.code,
    name: 'Bob',
  })
  assert.equal(room.phase, 'active')
  return { a, b, room, first }
}
const move = (s, room, cell) =>
  s.action('move', { round: room.round, revision: room.revision, cell })
test('100 rounds, double rematches, late resets and duplicate moves', async (t) => {
  let { a, b, room } = await pair(t)
  for (let i = 1; i <= 100; i++) {
    assert.equal(room.round, i)
    const pattern = [
      [0, 3, 1, 4, 2],
      [0, 1, 2, 4, 3, 7],
      [0, 1, 2, 4, 3, 5, 7, 6, 8],
    ][(i - 1) % 3]
    for (const [j, cell] of pattern.entries()) {
      const s = j % 2 ? b : a
      const next = await move(s, room, cell)
      assert.ok(next.room, JSON.stringify(next))
      if (!j) {
        assert.ok((await move(s, room, cell)).error)
        if (i > 1)
          assert.ok((await b.action('rematch', { round: i - 1 })).error)
      }
      room = next.room
    }
    assert.equal(room.result, ['X', 'O', 'draw'][(i - 1) % 3])
    const replies = await Promise.all(
      [a, b].map((s) => s.action('rematch', { round: i })),
    )
    assert.equal(replies.filter((r) => !r.error).length, 1)
    room = replies.find((r) => !r.error).room
  }
  assert.deepEqual(room.scores, { X: 34, O: 33, draw: 33 })
})
test('reserved seats, unauthorized requests, reconnection and takeover', async (t) => {
  let { a, b, room, first } = await pair(t)
  const code = room.code
  assert.ok(!JSON.stringify(room).includes(first.token))
  assert.ok((await move(b, room, 0)).error)
  room = (await move(a, room, 4)).room
  const c = await client(t)
  assert.ok((await c.action('join', { code, name: 'Eve' })).error)
  assert.ok(
    (await c.action('resume', { code, token: require('crypto').randomUUID() }))
      .error,
  )
  assert.ok((await move(c, room, 3)).error)
  const pause = new Promise((resolve) => b.once('state', resolve))
  a.disconnect()
  room = await pause
  assert.equal(room.phase, 'paused')
  assert.ok((await move(b, room, 3)).error)
  const saved = { code, token: first.token }
  let back = await c.action('resume', saved)
  assert.equal(back.you, 'X')
  assert.equal(back.room.board[4], 'X')
  assert.equal(back.room.turn, 'O')
  const d = await client(t)
  assert.ok((await d.action('resume', saved)).error)
  back = await d.action('resume', { ...saved, takeover: true })
  assert.equal(back.you, 'X')
  assert.ok((await c.action('sync')).error)
  assert.ok((await move(b, back.room, 0)).room)
  await d.action('leave')
  assert.ok((await b.action('sync')).error)
})
test('invalid code never creates a room, absent player expires', async (t) => {
  const c = await client(t)
  assert.ok((await c.action('join', { code: 'ABCDEF', name: 'C' })).error)
  const { a, b } = await pair(t)
  a.disconnect()
  await new Promise((r) => setTimeout(r, 1800))
  assert.ok((await b.action('sync')).error)
})
