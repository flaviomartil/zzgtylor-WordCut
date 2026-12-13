import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, jsonFile, openMovie } from './studioHelpers'

test('a minimum-sized gap between sub-millisecond word boundaries is selectable without rounding into speech', async ({
  page,
}) => {
  await openMovie(page, [
    { start: 0, end: 1.0004, text: 'Hello', speaker: 'A' },
    { start: 1.0204, end: 30, text: 'Again', speaker: 'B' },
  ])
  await button(page, 'Waveform cut').click()
  const dialog = page.getByRole('dialog')
  const apply = button(page, 'Cut selected audio')
  await dialog.locator('.range-plot').waitFor()
  await expect(dialog.getByRole('option')).toContainText('1.0004 – 1.0204 s')
  await expect(dialog.getByLabel('Start (seconds)')).toHaveValue('1.0004')
  await expect(dialog.getByLabel('End (seconds)')).toHaveValue('1.0204')
  expect(
    await dialog
      .locator('input')
      .evaluateAll((nodes) => nodes.every((n) => (n as HTMLInputElement).validity.valid)),
  ).toBe(true)
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect(page.locator('.words .silence.deleted')).toHaveCount(1)
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['Hello', 'Again'])
  await button(page, 'Undo').click()
  await expect(page.locator('.words .silence.deleted')).toHaveCount(0)
})

test('cut the second clip’s head, reopen the draft and cut the previous tail independently', async ({
  page,
}) => {
  await openMovie(page, [{ start: 0, end: 29.8, text: 'First', speaker: 'A' }])
  await button(page, 'Add media').click()
  const dialog = page.getByRole('dialog')
  await dialog
    .locator('input[type=file]')
    .first()
    .setInputFiles([
      { name: 'second.wav', mimeType: 'audio/wav', buffer: await readFile('public/voice/before.wav') },
      { ...jsonFile([{ start: 0.25, end: 9.9, text: 'Second', speaker: 'A' }]), name: 'second.json' },
    ])
  await button(page, 'Append clips').click()
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['First', 'Second'])
  const open = button(page, 'Waveform cut')
  const apply = button(page, 'Cut selected audio')
  await open.click()
  const select = dialog.getByLabel('Unlabelled interval')
  await expect(select.locator('option')).toHaveCount(2)
  await select.selectOption('1')
  await expect(dialog.getByLabel('Start (seconds)')).toHaveValue('30')
  await expect(dialog.getByLabel('End (seconds)')).toHaveValue('30.25')
  await apply.click()
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  await page.reload()
  await expect(page.locator('.words .token.silence.deleted')).toHaveCount(1)
  await open.click()
  await expect(dialog.getByLabel('Start (seconds)')).toHaveValue('29.8')
  await expect(dialog.getByLabel('End (seconds)')).toHaveValue('30')
  await apply.click()
  await expect(page.locator('.words .token.silence.deleted')).toHaveCount(2)
  await button(page, 'Undo').click()
  await button(page, 'Undo').click()
  await expect(page.locator('.words .token.silence')).toHaveCount(0)
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['First', 'Second'])
})
