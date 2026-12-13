import { test, expect } from '@playwright/test'
test('CPU works by default and a subtitle sidecar opens in cue mode without downloading a model', async ({
  page,
}) => {
  const models: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/models/')) models.push(r.url())
  })
  await page.goto('./')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  const box = page.getByRole('dialog')
  await expect(box.getByLabel('Processing mode')).toHaveValue('cpu', { timeout: 3000 })
  await box.getByLabel('Processing mode').selectOption('auto')
  await box.locator('input[type=file]').first().setInputFiles('public/voice/before.wav')
  await box.getByRole('button', { name: 'Project / JSON', exact: true }).click()
  const sidecar = box.locator('input[type=file]').last()
  await sidecar.setInputFiles({
    name: 'voice.vtt',
    mimeType: 'text/vtt',
    buffer: Buffer.from(
      'WEBVTT\n\n00:00.000 --> 00:01.000\n<v Jenny>First cue.\n\n00:05.000 --> 00:09.000\n<v Jane>Last cue.',
    ),
  })
  await box.getByRole('button', { name: 'Open project' }).click()
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['First cue.', 'Last cue.'])
  await expect(page.locator('.words .audible').first()).toBeVisible()
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  await page.reload()
  await expect(page.locator('.words .audible').first()).toBeVisible()
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['First cue.', 'Last cue.'])
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(box.getByLabel('Processing mode')).toHaveValue('auto')
  expect(models).toEqual([])
})
