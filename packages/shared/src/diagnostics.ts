import { z } from 'zod'

// Only these coarse, bounded measurements may cross the browser boundary.
export const DiagnosticSchema = z
  .object({
    kind: z.enum([
      'browser_exception',
      'promise_rejection',
      'render_exception',
      'storage_failure',
      'clipboard_failure',
      'connect_failed',
      'initial_connect',
      'reconnect',
      'disconnect',
      'restore_ok',
      'restore_failed',
      'restore_unavailable',
      'seat_busy',
      'move_ack',
      'rematch_ack',
      'join_ack',
      'create_ack',
      'action_timeout',
      'sync_failed',
      'sync_recovered',
      'suspected_game_stall',
      'stale_state',
      'protocol_mismatch',
    ]),
    ms: z.number().int().min(0).max(300000).optional(),
    action: z
      .enum(['create', 'join', 'resume', 'move', 'sync', 'rematch', 'leave'])
      .optional(),
    round: z.enum(['1', '2-3', '4-10', '11+']).optional(),
    device: z.enum(['mobile', 'desktop']).optional(),
    browser: z.enum(['firefox', 'safari', 'chromium', 'other']).optional(),
  })
  .strict()
  .refine(
    (s) =>
      ![
        'initial_connect',
        'reconnect',
        'restore_ok',
        'move_ack',
        'rematch_ack',
        'join_ack',
        'create_ack',
      ].includes(s.kind) || s.ms !== undefined,
  )
export type Diagnostic = z.infer<typeof DiagnosticSchema>
