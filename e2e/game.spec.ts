import { test, expect, Page } from '@playwright/test'
const cell = (p: Page, i: number) =>
  p.getByRole('button', { name: new RegExp('^Cell ' + i) })
test('host refresh, 10 rounds, resume, Back and rejoin on mobile', async ({
  browser,
  page: a,
}) => {
  const b = await browser.newPage({ viewport: { width: 320, height: 650 } })
  await a.goto('/')
  await expect(a.getByText('Connected', { exact: true })).toBeVisible()
  await a.evaluate(() => document.fonts.ready)
  await a.screenshot({ animations: 'disabled', path: 'test-results/lobby.png' })
  await a.getByLabel('Your name').fill('Ann')
  await a.getByRole('button', { name: 'Create game' }).click()
  await expect(a).toHaveURL(/room\/[A-Z2-9]{6}$/)
  const url = a.url()
  await a.reload()
  await expect(a.getByText('Waiting for your opponent')).toBeVisible()
  await b.goto('/')
  await b.getByLabel('Your name').fill('Bob')
  await b
    .getByLabel('Room code or invite link', { exact: true })
    .fill(url.slice(-6))
  await b.getByRole('button', { name: 'Join game' }).click()
  for (let i = 1; i <= 10; i++) {
    await expect(a.getByText('Round ' + i, { exact: true })).toBeVisible()
    await cell(a, 1).click()
    if (i === 3) {
      await b.screenshot({
        animations: 'disabled',
        path: 'test-results/mobile.png',
      })
      await a.reload()
      await expect(cell(a, 1)).toHaveAccessibleName('Cell 1, X')
      await b.goBack()
      await expect(a.getByText(/Waiting for Bob/)).toBeVisible()
      await b.getByRole('button', { name: /Resume game/ }).click()
    }
    if (i === 6) {
      await b.context().setOffline(true)
      await expect(a.getByText(/Waiting for Bob/)).toBeVisible({
        timeout: 48000,
      })
      await b.context().setOffline(false)
    }
    await cell(b, 4).click()
    await cell(a, 2).click()
    await cell(b, 5).click()
    await cell(a, 3).click()
    await expect(b.getByText('Ann wins!')).toBeVisible()
    if (i === 9) {
      await a.screenshot({
        animations: 'disabled',
        path: 'test-results/game.png',
      })
      await Promise.all([a.reload(), b.reload()])
      await expect(a.getByText('Ann wins!')).toBeVisible()
    }
    if (i < 10)
      await (i % 2 ? a : b).getByRole('button', { name: 'Play again' }).click()
  }
  for (const p of [a, b]) {
    await expect(p.getByTestId('score-X')).toHaveText('10')
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
  }
  await b.close()
})
