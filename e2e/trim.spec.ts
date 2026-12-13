import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, jsonFile, timed } from './studioHelpers'

test('fine trim auditions an actual loop and saves the millisecond edges for WAV and draft undo', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start
    Object.defineProperty(AudioBufferSourceNode.prototype, 'start', {
      value: function (...args: []) {
        const w = window as Window & { starts?: number; loops?: boolean }
        w.starts = (w.starts || 0) + 1
        if (this.loop) w.loops = true
        return start.apply(this, args)
      },
    })
  })
  await page.goto('./')
  await button(page, 'Import').click()
  const files = page.locator('.import-dialog input[type=file]')
  await files.first().setInputFiles('public/voice/before.wav')
  await button(page, 'Project / JSON').click()
  await files.last().setInputFiles(jsonFile(timed(3.3)))
  await button(page, 'Open project').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveCount(0)
  const items = page.locator('.words .token')
  await items.nth(1).click()
  await page.keyboard.press('Delete')
  await expect(items.nth(1)).toHaveClass(/deleted/)
  await expect(button(page, 'Fine trim')).toBeEnabled({ timeout: 1800 })
  await button(page, 'Fine trim').click()
  const left = dialog.getByRole('slider', { name: 'Cut start' })
  await left.press('ArrowRight')
  await expect(left).toHaveValue('1')
  await button(page, 'Start 10 ms later').click()
  await button(page, 'End 10 ms earlier').click()
  await expect(dialog.locator('.trim-total')).toContainText('6.621')
  await button(page, 'Loop preview').click()
  await expect(button(page, 'Stop loop')).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as Window & { starts?: number; loops?: boolean }
        return w.loops || Number(w.starts) > 4
      }),
    )
    .toBe(true)
  await page.screenshot({ path: info.outputPath('trim.png') })
  await button(page, 'Stop loop').click()
  await button(page, 'Apply trim').click()
  await expect(page.locator('.draft-btn.saved')).toBeVisible()
  await page.reload()
  await expect(items.nth(1)).toHaveClass(/deleted/)
  await button(page, 'Fine trim').click()
  await expect(left).toHaveValue('11')
  await button(page, 'Cancel').click()
  await button(page, 'Export').click()
  const pending = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const wav = await readFile(await (await pending).path())
  expect((wav.length - 44) / wav.readUInt32LE(28)).toBeCloseTo(6.621, 4)
  await button(page, 'Undo').click()
  await button(page, 'Fine trim').click()
  await expect(left).toHaveValue('0')
  await button(page, 'Cancel').click()
  await button(page, 'Undo').click()
  await expect(items.nth(1)).not.toHaveClass(/deleted/)
})
