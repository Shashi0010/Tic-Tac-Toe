import { test, expect } from '@playwright/test'

test('reconnect timing excludes Back navigation and measures real transport loss', async ({
  page,
}) => {
  const reports: { kind: string; ms?: number }[] = []
  const reconnects = () => reports.filter((r) => r.kind === 'reconnect')
  await page.route('**/diagnostics', (route) => {
    reports.push(route.request().postDataJSON())
    return route.fulfill({
      status: 204,
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  let breakTransport: (() => Promise<void>) | undefined
  await page.routeWebSocket(/socket\.io/, (ws) => {
    ws.connectToServer()
    breakTransport = () => ws.close()
  })
  await page.clock.install()
  await page.goto('/')
  await page.getByLabel('Your name').fill('Host')
  await page.getByRole('button', { name: 'Create game' }).click()
  await expect(page.getByText('Waiting for your opponent')).toBeVisible()
  await page.clock.fastForward(31000)
  await page.goBack()
  await page.getByRole('button', { name: /Resume game/ }).click()
  await expect(page.getByText('Waiting for your opponent')).toBeVisible()
  await expect.poll(() => reports.map((r) => r.kind)).toContain('restore_ok')
  expect(reconnects()).toHaveLength(0)
  expect(reports.filter((r) => r.kind === 'initial_connect')).toHaveLength(1)

  if (!breakTransport) throw Error('No connected transport')
  await breakTransport()
  await expect.poll(() => reports.map((r) => r.kind)).toContain('disconnect')
  await expect.poll(reconnects, { timeout: 10000 }).toHaveLength(1)
  expect(reconnects()[0].ms).toBeGreaterThan(0)
  expect(reconnects()[0].ms).toBeLessThan(10000)
  await expect(page.getByText('Waiting for your opponent')).toBeVisible()
})

test('dashboard requires authorization and never places its token in the URL', async ({
  page,
}) => {
  const api = process.env.VITE_SERVER_URL
  await page.goto(api + '/monitoring')
  const input = page.getByLabel('Monitoring token')
  await input.fill('wrong')
  await input.press('Enter')
  await expect(page.getByRole('status')).toContainText('Could not load')
  await input.fill('browser-tests-only-'.repeat(3))
  await input.press('Enter')
  await expect(page.getByText('Open rooms')).toBeVisible()
  expect(page.url()).toBe(api + '/monitoring')
  await page.screenshot({ path: 'test-results/health.png', fullPage: true })
  await page.getByText('All diagnostic counts').click()
  await expect(page.locator('#counts')).toBeVisible()
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByText('Open rooms')).toBeVisible()
  await page.getByRole('button', { name: 'Lock', exact: true }).click()
  await expect(input).toHaveValue('')
})
test('render exception offers a retry that restores the UI', async ({
  page,
}) => {
  await page.route(
    /\/src\/App\.tsx(\?.*)?$/,
    (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: 'export default function App(){throw new Error("Synthetic render failure")}',
      }),
    { times: 1 },
  )
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('E-1042')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel('Your name')).toBeVisible()
})
test('diagnostics are sanitized and collection outage never blocks a room', async ({
  page,
}) => {
  const seen: Record<string, unknown>[] = []
  await page.route('**/diagnostics', (route) => {
    expect(route.request().headers().referer).toBeUndefined()
    seen.push(route.request().postDataJSON())
    return route.abort()
  })
  await page.goto('/')
  await page.getByLabel('Your name').fill('SensitiveSample')
  await page.getByRole('button', { name: 'Create game' }).click()
  await expect(page.getByText('Waiting for your opponent')).toBeVisible()
  const code = page.url().slice(-6)
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'SensitiveSample ' + location.href }),
    )
    window.dispatchEvent(
      new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(),
        reason: 'SensitiveSample',
      }),
    )
  })
  await expect
    .poll(() => seen.map((e) => e.kind))
    .toEqual(
      expect.arrayContaining([
        'browser_exception',
        'promise_rejection',
        'create_ack',
      ]),
    )
  expect(JSON.stringify(seen)).not.toContain('SensitiveSample')
  expect(JSON.stringify(seen)).not.toContain(code)
  await page.reload()
  await expect(page.getByText('Waiting for your opponent')).toBeVisible()
  await expect.poll(() => seen.some((x) => x.kind === 'restore_ok')).toBe(true)
})
test('a move timeout needs failed sync evidence before reporting one stall', async ({
  page: a,
  browser,
}) => {
  const b = await browser.newPage()
  let suppress = false
  const seen: string[] = []
  await a.route('**/diagnostics', (route) => {
    seen.push(route.request().postDataJSON().kind)
    return route.fulfill({
      status: 204,
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await a.routeWebSocket(/socket\.io/, (ws) => {
    const backend = ws.connectToServer()
    ws.onMessage((frame) => {
      if (!(
        suppress &&
        typeof frame === 'string' &&
        frame.includes('"action"')
      ))
        backend.send(frame)
    })
  })
  await a.goto('/')
  await a.getByLabel('Your name').fill('Ann')
  await a.getByRole('button', { name: 'Create game' }).click()
  await expect(a).toHaveURL(/room\//)
  await b.goto(a.url())
  await b.getByLabel('Your name').fill('Bob')
  await b.getByRole('button', { name: 'Join game' }).click()
  await expect(a.getByText('Your turn')).toBeVisible()
  suppress = true
  await a.getByRole('button', { name: 'Cell 1, empty' }).click()
  await expect
    .poll(() => seen.includes('action_timeout'), { timeout: 10000 })
    .toBe(true)
  expect(seen).not.toContain('suspected_game_stall')
  await expect
    .poll(() => seen.includes('suspected_game_stall'), { timeout: 11000 })
    .toBe(true)
  suppress = false
  await expect
    .poll(() => seen.includes('sync_recovered'), { timeout: 9500 })
    .toBe(true)
  expect(seen.filter((s) => s === 'suspected_game_stall')).toHaveLength(1)
  await a.getByRole('button', { name: 'Cell 1, empty' }).click()
  await expect(b.getByText('Your turn')).toBeVisible()
  await b.close()
})
