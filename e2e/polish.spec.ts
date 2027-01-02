import { test, expect } from '@playwright/test'

test('normalizes codes, rejects lookalike URLs and joins with a link', async ({
  page,
  browser,
}) => {
  const guest = await browser.newPage({ viewport: { width: 360, height: 740 } })
  await page.goto('/')
  await page.getByLabel('Your name').fill('Olive')
  await page.getByRole('button', { name: 'Create game' }).click()
  await page.waitForURL(/room\/[A-Z2-9]{6}$/)
  await guest.goto('/')
  await guest.getByLabel('Your name').fill('Kai')
  const field = guest.getByLabel('Room code or invite link')
  for (const raw of [
    ' abc 234 ',
    'https://xomatch.vercel.app/room/abc234',
    'https://tic-tac-toe-web-ybv5.vercel.app/room/ABC234/',
  ]) {
    await field.fill(raw)
    await expect(field).toHaveValue('ABC234')
  }
  for (const raw of [
    'https://xomatch.vercel.app.example.org/room/ABC234',
    'https://example.org/room/ABC234',
    'ABC2345',
    'ABC123',
    'https://xomatch.vercel.app/room/ABC234?test=1',
  ]) {
    await field.fill(raw)
    await expect(guest.getByRole('alert')).toBeVisible()
    await expect(
      guest.getByRole('button', { name: 'Join game' }),
    ).toBeDisabled()
  }
  await field.evaluate((el, url) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', url)
    const init = {
      clipboardData,
      // Firefox reads synthetic paste content from dataType and data.
      dataType: 'text/plain',
      data: url,
      bubbles: true,
      cancelable: true,
    }
    el.dispatchEvent(new ClipboardEvent('paste', init))
  }, page.url())
  await expect(field).toHaveValue(page.url().slice(-6))
  await field.press('Enter')
  await expect(page.getByText('Both connected')).toBeVisible()
  await guest.close()
})
test('cleans legacy records, confirms deletion and preserves unrelated data and consent', async ({
  page,
}) => {
  await page.goto('/')
  await page.evaluate(() => {
    const s = { token: crypto.randomUUID(), name: 'Old name' }
    localStorage.setItem(
      'ttt-seat-ABC234',
      JSON.stringify({ ...s, code: 'ABC234' }),
    )
    localStorage.setItem(
      'ttt-seat-ABC235',
      JSON.stringify({
        ...s,
        code: 'ABC235',
        updated: Date.now() - 8 * 86400000,
      }),
    )
    localStorage.setItem('ttt-seat-ABC236', '{')
    localStorage.setItem('ttt-last', 'ABC234')
    localStorage.setItem('other', 'keep')
  })
  await page.reload()
  const resume = page.getByRole('button', { name: /Resume game/ })
  await expect(resume).toBeVisible()
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('ttt-seat-')),
    ),
  ).toEqual(['ttt-seat-ABC234'])
  expect(
    await page.evaluate(() => localStorage.getItem('ttt-seat-ABC234')),
  ).not.toContain('Old name')
  const privacy = page.getByRole('button', { name: 'Privacy', exact: true })
  await privacy.press('Enter')
  await page.getByRole('checkbox').check()
  await page.getByText('Clear saved game data').click()
  await page.getByText('Cancel').click()
  await page.keyboard.press('Escape')
  await expect(privacy).toBeFocused()
  await expect(resume).toBeVisible()
  await privacy.click()
  await page.getByText('Clear saved game data').click()
  await page.getByText('Clear keys').click()
  await expect(page.getByText('Saved game keys cleared.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(resume).toHaveCount(0)
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual([
    'other',
    'ttt-analytics',
  ])
})
test('clearing a live key keeps the game playable without recreating the key', async ({
  page,
  browser,
}) => {
  await page.goto('/')
  await page.getByLabel('Your name').fill('Alice')
  await page.getByRole('button', { name: 'Create game' }).click()
  await page.waitForURL(/room\/[A-Z2-9]{6}$/)
  const b = await browser.newPage()
  await b.goto(page.url())
  await b.getByLabel('Your name').fill('Bob')
  await b.getByRole('button', { name: 'Join game' }).click()
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await page.getByText('Clear saved game data').click()
  await page.getByText('Clear keys').click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Cell 1, empty' }).press('Space')
  await expect(b.getByRole('button', { name: 'Cell 1, X' })).toBeVisible()
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  )
  await expect(page.getByText(/No recovery key saved/)).toBeVisible()
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('ttt-seat-')),
    ),
  ).toEqual([])
  await b.close()
})
test('slow startup retry keeps both inputs and reaches the server', async ({
  page,
}) => {
  let delayed = true
  await page.routeWebSocket(/socket\.io/, (ws) => {
    if (!delayed) ws.connectToServer()
    else ws.close()
  })
  await page.goto('/')
  await page.getByLabel('Your name').fill('Sky')
  await page.getByLabel('Room code').fill('ABC234')
  await expect(page.getByText(/server may need a moment/)).toBeVisible({
    timeout: 10000,
  })
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeVisible({ timeout: 25000 })
  delayed = false
  await retry.click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({
    timeout: 10000,
  })
  await expect(page.getByLabel('Your name')).toHaveValue('Sky')
  await expect(page.getByLabel('Room code')).toHaveValue('ABC234')
  await expect(retry).toHaveCount(0)
})
test('privacy, keyboard and preview metadata fit the lobby and invite page', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1366, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto(width === 390 ? '/room/ABC234' : '/')
    await expect(page.getByText('Connected', { exact: true })).toBeVisible()
    await expect(page).toHaveTitle('XO Match — Play Tic-Tac-Toe With Friends')
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://xomatch.vercel.app/xo-match.png',
    )
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Your name')).toBeFocused()
    await page
      .getByRole('button', { name: 'Privacy', exact: true })
      .press('Space')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    expect(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    await page.keyboard.press('Escape')
  }
  const card = await page.request.get('/xo-match.png')
  const bytes = await card.body()
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630])
  expect(errors).toEqual([])
})
