import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { Token } from '../src/edl'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function fullTranscription(page: Page) {
  await button(page, 'Import').click()
  const dialog = page.getByRole('dialog')
  await page.getByLabel('Local model').selectOption('tiny')
  await dialog.locator('input[type=file]').first().setInputFiles('public/demo.mp3')
  await dialog.getByRole('checkbox', { name: 'Preview rough cut after transcription' }).uncheck()
  await button(page, 'Transcribe locally').click()
}

// A refresh interrupts inference after the first committed window. Resume via
// the same UI a creator would use. No mocks of the worker, IDB or media hash.
test('resumes an interrupted local transcription after reloading and reimporting the same recording', async ({
  page,
}, info) => {
  await page.goto('./')
  const dialog = page.getByRole('dialog')
  const status = dialog.getByRole('status')
  await fullTranscription(page)
  // The timer runs from 0% now. Interrupt only after the first 20 s window
  // has been saved and the next window is actually running on the CPU.
  await expect(status).toContainText(
    /Transcribing locally · CPU \(WASM\) · [1-9]\d?% · Part 2\/4 · \d+ s elapsed/,
    { timeout: 80000 },
  )
  await expect(status).not.toContainText('Resume unavailable')
  await page.reload()
  await fullTranscription(page)
  await expect(status).toContainText('Resumed at 20 s', { timeout: 60000 })
  await page.screenshot({ path: info.outputPath('checkpoint.png') })
  await expect(dialog).toHaveCount(0, { timeout: 90000 })
  await expect(page.locator('.draft-btn.saved')).toBeVisible()

  await button(page, 'Export').click()
  await dialog.getByRole('button', { name: /^JSON/ }).click()
  const saved = page.waitForEvent('download')
  await button(page, 'Export JSON').click()
  const path = await (await saved).path()
  const doc = JSON.parse(await readFile(path, 'utf8'))
  const words: Token[] = doc.tokens.filter((token: Token) => token.kind === 'word')
  expect(words[0].start).toBeLessThan(5)
  expect(words.at(-1)!.end).toBeGreaterThan(60)
  expect(words.every((word, i) => !i || word.start >= words[i - 1].end)).toBe(true)
  expect(doc.partial).toBeUndefined()
})
