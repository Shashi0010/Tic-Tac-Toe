const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { spawn } = require('node:child_process')
const { io } = require('socket.io-client')
test(
  'persistent room survives process replacement with both seats and exact turn',
  { skip: !process.env.TEST_REDIS_URL, timeout: 30000 },
  async (t) => {
    async function start() {
      const child = spawn(process.execPath, ['apps/server/dist/index.js'], {
        env: {
          ...process.env,
          PORT: '0',
          REDIS_URL: process.env.TEST_REDIS_URL,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      t.after(() => child.kill())
      const data = await Promise.race([
        once(child.stdout, 'data'),
        once(child, 'exit').then(() => {
          throw Error('Server failed to start')
        }),
      ])
      const url = 'http://127.0.0.1:' + String(data[0]).match(/port (\d+)/)[1]
      function connect() {
        const s = io(url, { transports: ['websocket'], reconnection: false })
        t.after(() => s.disconnect())
        return (type, fields = {}) =>
          s.timeout(4000).emitWithAck('action', { type, ...fields })
      }
      return [child, connect(), connect()]
    }
    const [first, a, b] = await start()
    const host = await a('create', { name: 'Ann' })
    const { code } = host.room
    const guest = await b('join', { name: 'Bob', code })
    let room = guest.room
    for (const [i, cell] of [0, 3, 1, 4, 2].entries()) {
      room = (
        await (i % 2 ? b : a)('move', {
          cell,
          round: 1,
          revision: room.revision,
        })
      ).room
    }
    room = (await a('rematch', { round: 1 })).room
    room = (await a('move', { cell: 6, round: 2, revision: room.revision }))
      .room
    const exited = once(first, 'exit')
    first.kill()
    await exited
    const [, a2, b2] = await start()
    const restored = await b2('resume', { code, token: guest.token })
    assert.equal(restored.room.phase, 'paused')
    const active = await a2('resume', { code, token: host.token })
    assert.equal(active.room.phase, 'active')
    assert.deepEqual(active.room.board, room.board)
    assert.deepEqual(active.room.scores, { X: 1, O: 0, draw: 0 })
    assert.equal(active.room.turn, 'O')
    const next = await b2('move', {
      round: 2,
      cell: 0,
      revision: active.room.revision,
    })
    assert.equal(next.room.board[0], 'O')
    await a2('leave')
  },
)
