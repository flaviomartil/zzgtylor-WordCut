import { test, expect } from '@playwright/test'
import { button } from './studioHelpers'

test('new cloud settings stay in one tab by default and remembered settings can be cleared', async ({
  page,
  context,
}) => {
  await page.goto('./')
  await button(page, 'API key').click()
  const check = page.getByRole('checkbox', { name: 'Remember on this device' })
  await expect(check).not.toBeChecked({ timeout: 1800 })
  await page.getByLabel('Google AI Studio API Key', { exact: true }).fill('test-placeholder-never-sent')
  await button(page, 'Save key').click()
  await page.reload()
  await button(page, 'API key').click()
  await expect(page.locator('input#key')).toHaveValue('test-placeholder-never-sent')
  const other = await context.newPage()
  await other.goto('./')
  await button(other, 'API key').click()
  await expect(other.locator('input#key')).toHaveValue('')
  await check.check()
  await button(page, 'Save key').click()
  await other.reload()
  await button(other, 'API key').click()
  await expect(other.getByRole('checkbox', { name: 'Remember on this device' })).toBeChecked()
  await expect(other.locator('input#key')).toHaveValue('test-placeholder-never-sent')
  await button(other, 'Remove key').click()
  await page.reload()
  await button(page, 'API key').click()
  await expect(page.locator('input#key')).toHaveValue('')
  await other.close()
})

test('help links to this repository and explains how to move a project, and export reports the active format', async ({
  page,
}) => {
  await page.goto('./')
  await button(page, 'Export').waitFor()
  await page.keyboard.press('?')
  const d = page.getByRole('dialog')
  await expect(d.getByRole('link', { name: /GitHub/ })).toHaveAttribute(
    'href',
    'https://github.com/zzgtylor/WordCut',
    { timeout: 2000 },
  )
  await expect(d).toContainText('original files')
  await page.keyboard.press('Escape')
  await button(page, 'Export').click()
  await expect(d).toContainText('24 kHz')
  await expect(d).toContainText('MB')
  await expect(d.getByRole('checkbox', { name: 'Render from original audio' })).toHaveCount(0)
})
