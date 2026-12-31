import { z } from 'zod'
export { default as release } from './release.json'
export type { Diagnostic } from './diagnostics'
export { DiagnosticSchema } from './diagnostics'
export type Mark = 'X' | 'O'
export type Result = Mark | 'draw'
export type Player = { name: string; mark: Mark; online: boolean }
export interface Room {
  code: string
  phase: 'waiting' | 'active' | 'paused'
  players: Player[]
  board: (Mark | null)[]
  scores: Record<Result, number>
  round: number
  revision: number
  turn: Mark
  result: Result | null
  line: number[]
  expiresAt: number | null
}
const name = z.string().trim().min(1).max(24)
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6}$/)
const round = z.number().int().positive()
export const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), name }),
  z.object({ type: z.literal('join'), name, code }),
  z.object({
    type: z.literal('resume'),
    code,
    token: z.string().uuid(),
    takeover: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('move'),
    round,
    revision: z.number().int().positive(),
    cell: z.number().int().min(0).max(8),
  }),
  z.object({ type: z.literal('rematch'), round }),
  z.object({ type: z.literal('sync') }),
  z.object({ type: z.literal('leave') }),
])
export type Action = z.infer<typeof ActionSchema>
export type Reply = {
  room?: Room
  you?: Mark
  token?: string
  error?: string
  reason?: 'gone' | 'busy' | 'offline'
}
