import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// Independent PCM fixture. Neither the import nor the browser test needs a model.
function silence(seconds: number) {
  const rate = 8000
  const bytes = Buffer.alloc(44 + seconds * rate * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

async function openRecording(page: Page, times: number[]) {
  const words = times.map((start, i) => ({ start, end: start + 1, speaker: 'Host', text: 'Word' + i }))
  await page.goto('./')
  await button(page, 'Import').click()
  const dialog = page.getByRole('dialog')
  const inputs = dialog.locator('input[type=file]')
  await inputs.first().setInputFiles({
    name: 'gaps.wav',
    mimeType: 'audio/wav',
    buffer: silence(words.at(-1)!.end),
  })
  await button(page, 'Project / JSON').click()
  await inputs.last().setInputFiles({
    name: 'words.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(words)),
  })
  await button(page, 'Open project').click()
  await expect(dialog).toHaveCount(0)
}

test('both quick tools and Rough Cut preserve an unlabelled 180 s until individual review', async ({
  page,
}, info) => {
  await openRecording(page, [0, 181])
  const duration = page.locator('.stats strong')
  await expect(duration).toHaveText('03:02.0')
  await expect(button(page, 'Shorten 0 gaps')).toBeDisabled()

  await button(page, 'AI Rough Cut').click()
  const dialog = page.getByRole('dialog')
  const checkbox = dialog.getByRole('checkbox', { name: 'Shorten gap at 00:01.0' })
  await button(page, 'Check gaps').click()
  await expect(checkbox).not.toBeChecked()
  await expect(button(page, 'Apply selected')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  await button(page, 'Review 1 long gap').click()
  await expect(checkbox).not.toBeChecked()
  await button(page, 'Play here 00:01.0').click()
  await expect(button(page, 'Before')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByRole('slider')).toHaveAttribute('max', '182')
  await page.screenshot({ path: info.outputPath('long-gap-review.png') })
  await checkbox.check()
  await expect(button(page, 'After')).toHaveAttribute('aria-pressed', 'true')
  const preview = Number(await dialog.getByRole('slider').getAttribute('max'))
  expect(preview).toBeCloseTo(2.3, 5)
  await button(page, 'Apply all').click()
  await expect(duration).toHaveText('00:02.3')

  await button(page, 'Export').click()
  const pending = page.waitForEvent('download')
  await button(page, 'Export WAV').click()
  const wav = await readFile(await (await pending).path())
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect((wav.length - 44) / wav.readUInt32LE(28)).toBeCloseTo(preview, 5)
  await button(page, 'Undo').click()
  await expect(duration).toHaveText('03:02.0')
  await expect(button(page, 'Shorten 0 gaps')).toBeDisabled()
})

test('global and category toggles only enable ordinary gaps and side-panel review is isolated', async ({
  page,
}) => {
  await openRecording(page, [0, 2, 10])
  await button(page, 'AI Rough Cut').click()
  const dialog = page.getByRole('dialog')
  await button(page, 'Review edits').click()
  const special = dialog.getByRole('checkbox', { name: 'Shorten gap at 00:03.0' })
  await button(page, 'Deselect all').click()
  await button(page, 'Select all').click()
  await expect(special).not.toBeChecked()
  const group = dialog.getByRole('button', { name: /^Long gaps/ })
  await group.click()
  await group.click()
  await expect(special).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await button(page, 'Review 1 long gap').click()
  await expect(dialog.getByRole('checkbox')).toHaveCount(1)
  await special.check()
  await button(page, 'Apply all').click()
  await expect(page.locator('.stats strong')).toHaveText('00:04.3')
  await button(page, 'Undo').click()
  await button(page, 'Shorten 1 gap').click()
  await expect(page.locator('.stats strong')).toHaveText('00:10.3')
  await expect(button(page, 'Review 1 long gap')).toBeVisible()
})
