const { test } = require('node:test')
const assert = require('node:assert/strict')
const { create, play } = require('../apps/server/dist/RoomManager')
const { ActionSchema } = require('@tic-tac-toe/shared')
test('all eight lines, one win only and no changes from invalid moves', () => {
  for (const line of [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ]) {
    const { room } = create('ABCDEF')
    room.phase = 'active'
    room.round = 1
    function move(mark, cell) {
      return play(room, mark, {
        type: 'move',
        cell,
        revision: room.revision,
        round: 1,
      })
    }
    const rest = room.board.map((_, i) => i).filter((i) => !line.includes(i))
    assert.ok(move('O', line[0]))
    assert.equal(move('X', line[0]), undefined)
    assert.ok(move('O', line[0]))
    assert.ok(play(room, 'O', { type: 'rematch', round: 1 }))
    assert.equal(move('O', rest[0]), undefined)
    assert.equal(move('X', line[1]), undefined)
    assert.equal(move('O', rest[1]), undefined)
    assert.equal(move('X', line[2]), undefined)
    assert.deepEqual(room.line, line)
    assert.equal(room.result, 'X')
    assert.ok(move('X', line[2]))
    assert.equal(room.scores.X, 1)
  }
})
test('reject malformed actions before touching the board', () => {
  for (const cell of [null, undefined, 1.1, -1, 9, '1']) {
    assert.equal(
      ActionSchema.safeParse({ type: 'move', cell, revision: 10, round: 1 })
        .success,
      false,
    )
  }
  assert.equal(
    ActionSchema.safeParse({ type: 'create', name: '  ' }).success,
    false,
  )
})
