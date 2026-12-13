import { expect, test } from '@playwright/test'
import { button, openMovie } from './studioHelpers'

for (const locale of ['zh-CN', 'en-US']) {
  test.describe(locale, () => {
    test.use({ locale })
    test('editing statistics remain in view on laptop displays', async ({ page }) => {
      await page.goto('./')
      await page.locator('.stats strong').last().waitFor()
      for (const [width, height] of [
        [1366, 768],
        [1280, 800],
        [1024, 700],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height })
        const { stats, edge } = await page.evaluate(() => ({
          stats: document.querySelector('.stats')!.getBoundingClientRect().bottom,
          edge: document.querySelector('aside')!.getBoundingClientRect().bottom,
        }))
        expect.soft(stats, `${width}×${height}`).toBeLessThanOrEqual(edge + 1)
      }
    })
    test('the selection bar stays outside the readable text on compact screens', async ({ page }) => {
      await page.goto('./')
      await page.locator('.words .token').first().waitFor()
      for (const [width, height] of [
        [390, 844],
        [360, 720],
        [320, 645],
      ]) {
        await page.setViewportSize({ width, height })
        await page.locator('.words .token').first().click()
        const pageRect = await page.locator('.page').boundingBox()
        const selected = await page.locator('.selection').boundingBox()
        expect.soft(pageRect!.y + pageRect!.height).toBeLessThanOrEqual(selected!.y + 1)
        expect.soft(selected!.height).toBeLessThanOrEqual(54)
        expect.soft(selected!.x).toBeGreaterThanOrEqual(0)
        await page.keyboard.press('Escape')
      }
    })
  })
}

test('keyboard users can open a named dialog from the toolbar with Space and return with Escape', async ({
  page,
}) => {
  await openMovie(page)
  const arrange = button(page, 'Arrange paragraphs')
  await arrange.focus()
  await page.keyboard.press('Space')
  const dialog = page.getByRole('dialog', { name: 'Arrange paragraphs' })
  await expect(dialog).toBeVisible({ timeout: 1900 })
  await expect(dialog).toHaveAttribute('aria-labelledby', /.+/)
  await page.keyboard.press('Escape')
  await expect(arrange).toBeFocused()
})

test('the first import screen offers existing subtitles without a model download', async ({ page }) => {
  await page.goto('./')
  await page.setViewportSize({ width: 360, height: 720 })
  await button(page, 'Import').click()
  const pick = page.getByRole('button', { name: /SRT.*VTT/ })
  await expect(pick).toBeVisible({ timeout: 1900 })
  const pending = page.waitForEvent('filechooser')
  await pick.click()
  await (await pending).setFiles('public/examples/before.vtt')
  await expect(button(page, 'Project / JSON')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toContainText('before.vtt')
})

test('closing the review dialog keeps the active transcript search and selection', async ({ page }) => {
  await openMovie(page)
  await page.keyboard.press('Control+f')
  const input = page.getByPlaceholder('Search the transcript')
  await input.fill('Taipei')
  await button(page, 'Retranscribe selection').click()
  const dialog = page.getByRole('dialog', { name: 'Retranscribe selection' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(input).toHaveValue('Taipei', { timeout: 1500 })
  await expect(page.locator('.token.selected')).toContainText('Hello from Taipei!')
  await page.keyboard.press('Escape')
  await expect(input).toHaveCount(0)
})

test('the waveform button preserves both five-second controls and fits between layout breakpoints', async ({
  page,
}, info) => {
  await page.goto('./')
  await page.locator('.wave').waitFor()
  for (const lang of ['en', 'zh']) {
    if (lang === 'zh') await button(page, 'Switch to Chinese').click()
    for (const w of [
      320, 360, 390, 414, 460, 560, 561, 580, 640, 741, 760, 810, 901, 1024, 1101, 1150, 1201, 1366,
    ]) {
      await page.setViewportSize({ width: w, height: 760 })
      const metrics = await page.locator('.transport').evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const all = [...el.querySelectorAll('button')]
          .map((b) => b.getBoundingClientRect())
          .filter((b) => b.width)
        const skip = [...el.querySelectorAll('.skip')].filter((b) => b.getBoundingClientRect().width > 0)
        return {
          skip: skip.length,
          overflow: all.some(
            (b) =>
              b.right > rect.right + 1 ||
              b.left < rect.left - 1 ||
              b.bottom > rect.bottom + 1 ||
              b.top < rect.top - 1,
          ),
        }
      })
      expect(metrics, lang + ' ' + w).toEqual({ skip: 2, overflow: false })
      if (w === 390) await page.screenshot({ path: info.outputPath('phone-' + lang + '.png') })
    }
  }
})
