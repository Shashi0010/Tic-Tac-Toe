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
const name = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u)
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6}$/)
const round = z.number().int().positive()
export const ActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), name }),
  z.strictObject({ type: z.literal('join'), name, code }),
  z.strictObject({
    type: z.literal('resume'),
    code,
    token: z.string().uuid(),
    takeover: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('move'),
    round,
    revision: z.number().int().positive(),
    cell: z.number().int().min(0).max(8),
  }),
  z.strictObject({ type: z.literal('rematch'), round }),
  z.strictObject({ type: z.literal('sync') }),
  z.strictObject({ type: z.literal('leave') }),
])
export type Action = z.infer<typeof ActionSchema>
export type Reply = {
  room?: Room
  you?: Mark
  token?: string
  error?: string
  reason?: 'gone' | 'busy' | 'offline' | 'limited' | 'capacity'
}
