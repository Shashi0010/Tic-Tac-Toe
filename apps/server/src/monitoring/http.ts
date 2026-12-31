import type { RequestListener } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { DiagnosticSchema } from '@tic-tac-toe/shared'
import { Metrics, serverVersion } from './metrics'
import { dashboard } from './dashboard'
interface Options {
  metrics: Metrics
  origins: string[]
  ready: () => boolean
  active: () => { rooms: number; sockets: number; paused: number }
}
export function routes({
  metrics,
  origins,
  ready,
  active,
}: Options): RequestListener {
  const token = process.env.MONITORING_TOKEN ?? ''
  let budget = 600
  let resetAt = Date.now() + 60000
  return (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const path = req.url?.split('?')[0]
    function reply(status: number, body?: object) {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body))
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/health') return reply(200, { status: 'healthy' })
      if (path === '/ready')
        return ready()
          ? reply(200, { status: 'ready', socketServer: 'available' })
          : reply(503, { status: 'unavailable' })
      if (path === '/version') return reply(200, serverVersion)
      if (metrics.enabled && token.length >= 32) {
        if (path === '/monitoring') {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
          })
          return res.end(dashboard)
        }
        if (path === '/metrics') {
          const supplied = Buffer.from(req.headers.authorization ?? '')
          const required = Buffer.from('Bearer ' + token)
          if (
            supplied.length !== required.length ||
            !timingSafeEqual(supplied, required)
          )
            return reply(401)
          return reply(200, { ...metrics.snapshot(), active: active() })
        }
      }
      return reply(404)
    }
    if (!metrics.enabled || req.method !== 'POST' || path !== '/diagnostics')
      return reply(404)
    const origin = req.headers.origin
    if (!origin || !origins.includes(origin)) return reply(403)
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    if (req.headers['content-type']?.split(';')[0] !== 'text/plain')
      return reply(415)
    if (Date.now() >= resetAt) {
      resetAt = Date.now() + 60000
      budget = 600
    }
    if (budget-- <= 0) return reply(429)
    if (Number(req.headers['content-length']) > 512) return reply(413)
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      if (res.writableEnded) return
      if (raw.length + chunk.length > 512) return reply(413)
      raw += chunk.toString('utf8')
    })
    req.on('error', () => {
      if (!res.writableEnded) reply(400)
    })
    req.on('end', () => {
      if (res.writableEnded) return
      try {
        const parsed = DiagnosticSchema.safeParse(JSON.parse(raw))
        if (!parsed.success) return reply(400)
        metrics.record(parsed.data)
        return reply(204)
      } catch {
        return reply(400)
      }
    })
  }
}
