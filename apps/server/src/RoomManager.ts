import { randomInt, randomUUID } from 'node:crypto'
import { setting } from './limits'
import type { Action, Mark, Room } from '@tic-tac-toe/shared'

export const grace = setting('GRACE_MS', 600000, 86400000)
export const empty = setting('EMPTY_MS', 1800000, 86400000)
export type Match = {
  room: Room
  waitUntil?: number
  tokens: Partial<Record<Mark, string>>
  sockets: Partial<Record<Mark, string>>
}
export function newCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join(
    '',
  )
}
export function create(code: string): Match {
  return {
    room: {
      code,
      phase: 'waiting',
      players: [],
      board: Array(9).fill(null),
      round: 0,
      revision: 0,
      turn: 'X',
      result: null,
      line: [],
      scores: { X: 0, O: 0, draw: 0 },
      expiresAt: null,
    },
    tokens: {},
    sockets: {},
  }
}
export function presence(m: Match) {
  const { room } = m
  for (const p of room.players) p.online = !!m.sockets[p.mark]
  const count = room.players.filter((p) => p.online).length
  room.phase =
    count < room.players.length ? 'paused' : count === 2 ? 'active' : 'waiting'
  room.expiresAt =
    room.phase === 'paused' ? Date.now() + (count ? grace : empty) : null
}
export function seat(m: Match, mark: Mark, name: string) {
  m.room.players.push({ name, mark, online: true })
  m.tokens[mark] = randomUUID()
  if (mark === 'O') m.room.round = 1
}
const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
]
export function play(
  room: Room,
  who: Mark,
  action: Extract<Action, { type: 'move' | 'rematch' }>,
): string | undefined {
  if (room.phase !== 'active') return 'Waiting for your opponent to connect.'
  if (action.round !== room.round) return 'A new round has already started.'
  if (action.type === 'rematch') {
    if (!room.result) return 'Finish the current round first.'
    room.board.fill(null)
    room.result = null
    room.line = []
    room.round++
    room.turn = 'X'
    return
  }
  if (action.revision !== room.revision)
    return 'The board changed. Check your turn.'
  if (room.result || who !== room.turn || room.board[action.cell])
    return 'That move is unavailable.'
  room.board[action.cell] = who
  room.line =
    lines.find((line) => line.every((i) => room.board[i] === who)) ?? []
  if (room.line.length) room.result = who
  else if (!room.board.includes(null)) room.result = 'draw'
  else room.turn = who === 'X' ? 'O' : 'X'
  if (room.result) room.scores[room.result]++
}
