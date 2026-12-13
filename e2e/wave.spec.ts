import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, jsonFile, openMovie } from './studioHelpers'

test('drag a waveform range, audition, type boundaries, reopen saved draft and undo the isolated cut', async ({
  page,
}, info) => {
  await page.goto('./')
  await button(page, 'Import').click()
  const files = page.locator('.import-dialog input[type=file]')
  await files.first().setInputFiles('public/voice/before.wav')
  await button(page, 'Project / JSON').click()
  await files.last().setInputFiles(
    jsonFile([
      { start: 0, end: 1, text: 'Head', speaker: 'A' },
      { start: 6, end: 9.9, text: 'End', speaker: 'A' },
    ]),
  )
  await button(page, 'Open project').click()
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  const open = button(page, 'Waveform cut')
  await expect(open).toBeVisible({ timeout: 1800 })
  await open.click()
  const dialog = page.getByRole('dialog')
  const area = dialog.locator('.range-plot')
  const box = (await area.boundingBox())!
  const x = (t: number) => box.x + box.width * t
  await page.mouse.move(x(0.63), box.y + 12)
  await page.mouse.down()
  await page.mouse.move(x(0.31), box.y + 12, { steps: 5 })
  await page.mouse.up()
  const first = dialog.getByLabel('Start (seconds)'),
    last = dialog.getByLabel('End (seconds)')
  expect(+(await first.inputValue())).toBeCloseTo(2.55, 1)
  expect(+(await last.inputValue())).toBeCloseTo(4.15, 1)
  await first.fill('0.9')
  const apply = button(page, 'Cut selected audio')
  await expect(apply).toBeDisabled()
  await first.fill('2.125')
  await last.fill('2.625')
  await button(page, 'Play selected audio').click()
  await expect(button(page, 'Stop listening')).toBeVisible()
  await button(page, 'Stop listening').click()
  await button(page, 'Loop edited join').click()
  await expect(button(page, 'Stop loop')).toBeVisible()
  await page.screenshot({ path: info.outputPath('waveform.png') })
  await apply.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  await page.reload()
  const removed = page.locator('.words .token.silence.deleted')
  await expect(removed).toHaveCount(1)
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['Head', 'End'])
  await button(page, 'Export').click()
  const pending = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const wav = await readFile(await (await pending).path())
  expect((wav.length - 44) / wav.readUInt32LE(28)).toBeCloseTo(9.4, 2)
  await button(page, 'Undo').click()
  await expect(removed).toHaveCount(0)
  await expect(page.locator('.words .token.silence')).toHaveCount(1)
  await button(page, 'Redo').click()
  await expect(removed).toHaveCount(1)
})
test('no words or source clock move on cancel, and the range tools fit compact screens', async ({
  page,
}, info) => {
  await openMovie(page)
  const open = button(page, 'Waveform cut')
  await open.click()
  await expect(page.getByRole('dialog')).toContainText('No unlabelled interval')
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await openMovie(page, [
    { start: 0, end: 4, text: 'Hello', speaker: 'A' },
    { start: 15, end: 30, text: 'Again', speaker: 'B' },
  ])
  await expect(page.locator('.words .token:not(.silence)')).toHaveText(['Hello', 'Again'])
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  const clock = page.locator('.transport .time strong')
  const original = await clock.innerText()
  for (const width of [390, 320, 768, 1024]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(open).toBeVisible()
    const controls = page.locator('.transport-right')
    await expect(controls).toBeVisible()
    await expect
      .poll(() =>
        controls.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return rect.width > 0 ? rect.right : Infinity
        }),
      )
      .toBeLessThanOrEqual(width + 1)
    await open.click()
    const modal = page.getByRole('dialog')
    await expect(modal.locator('.range-plot')).toBeVisible()
    expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    if (width === 390) await page.screenshot({ path: info.outputPath('compact-wave.png') })
    await button(page, 'Cancel').click()
    await expect(clock).toHaveText(original)
    await expect(page.locator('.words .token:not(.silence)')).toHaveText(['Hello', 'Again'])
    await expect(page.locator('.words .token.deleted')).toHaveCount(0)
  }
})
