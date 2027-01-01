import { test, expect, type Page } from '@playwright/test'

const sizes = [
  [280, 653],
  [320, 568],
  [360, 740],
  [390, 844],
  [430, 932],
  [568, 320],
  [600, 320],
  [640, 568],
  [844, 390],
  [1024, 512],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1920, 1080],
]
async function checkLayout(page: Page, view: string) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const geometry = await page.evaluate(() => {
      const board = document.querySelector('.board')?.getBoundingClientRect()
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        board: board ? Math.abs(board.width - board.height) < 2 : true,
        clipped: [
          ...document.querySelectorAll(
            'button,input,.code,.scores,.board,dialog[open]',
          ),
        ]
          .filter((e) => {
            const r = e.getBoundingClientRect()
            return r.width && (r.left < -1 || r.right > innerWidth + 1)
          })
          .map((e) => e.className),
      }
    })
    expect(geometry, view + ' ' + width + 'x' + height).toEqual({
      overflow: false,
      board: true,
      clipped: [],
    })
    if ([320, 390, 844, 1366].includes(width))
      await page.screenshot({
        animations: 'disabled',
        fullPage: true,
        path: 'test-results/' + view + width + '.png',
      })
  }
}
test('device theme, saved override, keyboard, storage restrictions and reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/')
  const toggle = page.getByRole('switch', { name: 'Dark mode' })
  await expect(toggle).toBeChecked()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(toggle).not.toBeChecked()
  await toggle.press('Space')
  await page.reload()
  await expect(toggle).toBeChecked()
  await page.getByRole('button', { name: 'Privacy', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCSS('animation-name', 'none')
  await page.keyboard.press('Escape')
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw Error('blocked')
      },
    })
  })
  await page.reload()
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
})
test('responsive dark lobby, waiting, gameplay, result and dialog', async ({
  page,
  browser,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await checkLayout(page, 'lobbyDark')
  await page.getByLabel('Your name').fill('River')
  await page.getByRole('button', { name: 'Create game' }).click()
  await page.getByText('Waiting for your opponent').waitFor()
  await checkLayout(page, 'waitingDark')
  const guest = await browser.newPage()
  await guest.goto(page.url())
  await guest.getByLabel('Your name').fill('TaylorWithAVeryLongName')
  await guest.getByRole('button', { name: 'Join game' }).click()
  for (const [i, n] of [1, 4, 2, 5, 3].entries()) {
    await (i % 2 ? guest : page)
      .getByRole('button', { name: 'Cell ' + n + ', empty' })
      .click()
    if (i === 1) {
      await page.getByText('Your turn').waitFor()
      await checkLayout(page, 'playingDark')
      const toggle = page.getByRole('switch')
      await toggle.click()
      await expect(
        page.getByRole('button', { name: 'Cell 4, O' }),
      ).toBeVisible()
      await toggle.click()
    }
  }
  await page.getByText('River wins!').waitFor()
  await checkLayout(page, 'wonDark')
  await page.getByRole('button', { name: 'Leave room' }).click()
  await checkLayout(page, 'dialogDark')
  await page.getByText('End match').click()
  await guest.close()
})
