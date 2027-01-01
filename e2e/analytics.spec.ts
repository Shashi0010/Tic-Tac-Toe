import { test, expect } from '@playwright/test'
test('optional analytics are off by default, persist with permission and stop on withdrawal', async ({
  page,
}) => {
  const frames: string[] = []
  page.on('websocket', (socket) =>
    socket.on('framesent', ({ payload }) => {
      if (String(payload).includes('analytics_')) frames.push(String(payload))
    }),
  )
  await page.goto('/room/ABC234')
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  expect(frames).toHaveLength(0)
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  const toggle = page.getByRole('checkbox')
  await toggle.check()
  await expect.poll(() => frames.length).toBe(3)
  expect(frames.join()).toContain('invite_opened')
  expect(frames.join()).not.toContain('ABC234')
  const id = await page.evaluate(() => localStorage.getItem('ttt-analytics'))
  expect(id).toMatch(/^[a-f0-9]{32}$/)
  await page.reload()
  await expect.poll(() => frames.length).toBe(6)
  expect(frames[3]).toContain(id!)
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await toggle.uncheck()
  await expect.poll(() => frames.at(-1)).toContain('"analytics_identity",null')
  expect(
    await page.evaluate(() => localStorage.getItem('ttt-analytics')),
  ).toBeNull()
})
for (const flag of ['doNotTrack', 'globalPrivacyControl']) {
  test(flag + ' overrides stored permission', async ({ page }) => {
    await page.addInitScript((flag) => {
      Object.defineProperty(navigator, flag, {
        value: flag === 'doNotTrack' ? '1' : true,
      })
      localStorage.setItem('ttt-analytics', 'a'.repeat(32))
    }, flag)
    const frames: string[] = []
    page.on('websocket', (s) =>
      s.on('framesent', (f) => frames.push(String(f.payload))),
    )
    await page.goto('/')
    await expect(page.getByText('Connected', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Privacy', exact: true }).click()
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    expect(frames.join()).not.toContain('analytics_')
  })
}
