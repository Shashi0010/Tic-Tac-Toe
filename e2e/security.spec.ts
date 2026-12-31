import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'

// Exercise the compiled bundle under the checked-in policy. Substitute only
// the test server origin, and keep all requests on loopback.
test('production CSP allows a local invite, refresh and recovery', async ({
  page,
}) => {
  const api = process.env.VITE_SERVER_URL!
  expect(api).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  const config = JSON.parse(readFileSync('apps/web/vercel.json', 'utf8'))
  const headers: Record<string, string> = {}
  for (const { key, value } of config.headers[0].headers) headers[key] = value
  const policy = headers['Content-Security-Policy']
  expect(policy).not.toContain('unsafe-inline')
  expect(policy).toContain("frame-ancestors 'none'")
  const remote = 'https://tic-tac-toe-server-3dd0.onrender.com'
  expect(policy).toContain(remote.replace('https:', 'wss:'))
  headers['Content-Security-Policy'] = policy
    .replace(remote, api)
    .replace(remote.replace('https:', 'wss:'), api.replace('http:', 'ws:'))
  const blocked: string[] = []
  page.on('console', (msg) => {
    if (/violates.*Content Security Policy/i.test(msg.text()))
      blocked.push(msg.text())
  })
  const server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://127.0.0.1:5198').pathname
    if (path === '/' || path.startsWith('/room/')) {
      res.writeHead(200, { ...headers, 'content-type': 'text/html' })
      return res.end(readFileSync('apps/web/dist/index.html'))
    }
    const mime: Record<string, string> = {
      css: 'text/css',
      js: 'application/javascript',
      woff2: 'font/woff2',
      svg: 'image/svg+xml',
    }
    if (
      !/^\/assets\/[\w.-]+\.(js|css|woff2)$/.test(path) &&
      path !== '/favicon.svg'
    ) {
      res.writeHead(404)
      return res.end()
    }
    const body = readFileSync(resolve('apps/web/dist', '.' + path))
    res.writeHead(200, { 'content-type': mime[path.split('.').pop()!] })
    res.end(
      path.endsWith('.js') ? body.toString().replaceAll(remote, api) : body,
    )
  })
  server.listen(5198, '127.0.0.1')
  await once(server, 'listening')
  try {
    await page.goto('http://127.0.0.1:5198/')
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({
      timeout: 6000,
    })
    await page.getByLabel('Your name').fill('Test player')
    await page.getByRole('button', { name: 'Create game' }).click()
    await expect(page.getByText('Waiting for your opponent')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Waiting for your opponent')).toBeVisible()
    expect(blocked).toEqual([])
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
test('private monitoring dashboard runs with nonce policy and clears input', async ({
  page,
}) => {
  await page.goto(process.env.VITE_SERVER_URL + '/monitoring')
  const field = page.getByLabel('Monitoring token')
  await field.fill('browser-tests-only-'.repeat(3))
  await field.press('Enter')
  await expect(page.getByText('Waiting rooms', { exact: true })).toBeVisible()
  await expect(field).toHaveValue('')
  await expect(page.getByText('Process memory (MiB)')).toBeVisible()
})
