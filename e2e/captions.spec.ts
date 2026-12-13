import { test, expect } from '@playwright/test'
import { button, openMovie, exportMovie, pixels } from './studioHelpers'

test('MP4 burn-in paints styled text in edited time and can be disabled for clean exports', async ({
  page,
}, info) => {
  await openMovie(page)
  await page.locator('.words .token').first().click()
  await page.keyboard.press('Backspace')
  await button(page, 'Export').click()
  const toggle = page.getByLabel('Burn captions into MP4')
  await expect(toggle).toBeVisible({ timeout: 2500 })
  await expect(toggle).not.toBeChecked()
  await toggle.check()
  await page.getByLabel('Caption style').selectOption('gold')
  await page.getByLabel('Caption size').selectOption('large')
  await page.getByLabel('Caption position').selectOption('top')
  await page.getByLabel('Show speaker names').check()
  await expect(page.locator('.caption-preview canvas')).toBeVisible()
  await expect(page.locator('.caption-preview canvas')).toHaveAttribute(
    'aria-label',
    /Voice 2.*Listen to this part/,
  )
  await page.screenshot({ path: info.outputPath('caption-preview.png') })
  const path = info.outputPath('gold.mp4')
  await exportMovie(page, path)
  const rendered = await pixels(page, path, 0.4)
  expect(rendered.duration).toBeCloseTo(20, 0)
  expect(rendered.top.gold).toBeGreaterThan(750)
  await button(page, 'Export').click()
  await expect(toggle).not.toBeChecked()
  const clean = info.outputPath('clean.mp4')
  await exportMovie(page, clean)
  const plain = await pixels(page, clean, 0.4)
  expect(rendered.top.gold - plain.top.gold).toBeGreaterThan(600)
  expect(Math.abs(rendered.bottom.gold - plain.bottom.gold)).toBeLessThan(300)
})
