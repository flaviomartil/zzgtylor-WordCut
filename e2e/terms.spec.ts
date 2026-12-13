import { test, expect } from '@playwright/test'
import { button, openMovie } from './studioHelpers'
test('glossary previews multiword changes, supports exceptions, persists locally, never alters adjacent words and undoes the whole batch', async ({
  page,
}, info) => {
  const texts = ['Word', 'cut,', '沉', '默', '沉默', 'Again']
  await openMovie(
    page,
    texts.map((text, i) => ({ text, start: i * 5, end: i * 5 + 5, speaker: 'A' })),
  )
  const words = page.locator('.words .token')
  await expect(button(page, 'Glossary')).toBeVisible({ timeout: 1500 })
  await button(page, 'Glossary').click()
  const d = page.getByRole('dialog')
  const input = d.getByLabel('Replacement pairs')
  const dict = 'word cut => WordCut\n沉默 => 陈默'
  await input.fill(dict)
  await button(page, 'Save glossary').click()
  await expect(d.getByRole('status')).toContainText('Saved')
  const checks = d.getByRole('checkbox')
  await expect(checks).toHaveCount(3)
  await checks.last().uncheck()
  await page.screenshot({ path: info.outputPath('glossary.png') })
  await button(page, 'Apply corrections').click()
  await expect(words).toHaveText(['WordCut,', '陈默', '沉默', 'Again'])
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  await page.reload()
  await expect(words).toHaveText(['WordCut,', '陈默', '沉默', 'Again'])
  await button(page, 'Glossary').click()
  await expect(input).toHaveValue(dict)
  await expect(checks).toHaveCount(1)
  await button(page, 'Cancel').click()
  await button(page, 'Undo').click()
  await expect(words).toHaveText(texts)
})
