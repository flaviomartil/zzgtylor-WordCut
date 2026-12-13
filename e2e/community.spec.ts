import { expect, test } from '@playwright/test'

const repo = 'https://github.com/zzgtylor/WordCut'
const site = 'https://zzgtylor.github.io/WordCut/'

test('the editor links to its source without displacing editing controls', async ({ page }) => {
  await page.goto('./')
  const header = page.getByRole('banner')
  await header.getByRole('button', { name: 'Export' }).waitFor()
  const source = header.getByRole('link', { name: /GitHub/ })
  await expect(source).toHaveAttribute('href', repo, { timeout: 2500 })
  await expect(source).toHaveAttribute('target', '_blank')
  await expect(source).toHaveAttribute('rel', /noreferrer/)
  for (const language of ['en', 'zh']) {
    if (language === 'zh') {
      await header.getByRole('button', { name: 'Switch to Chinese' }).click()
      // Changing the locale also loads a new sample in a modal that covers the header.
      await expect(header.getByRole('button', { name: '切换至英语' })).toBeEnabled()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(header.getByRole('button', { name: '重命名项目' })).toContainText('城市漫游')
    }
    await expect(source).toHaveAccessibleName(language === 'en' ? /new tab/i : /新标签页/)
    for (const width of [1366, 1101, 1024, 901, 741, 740, 561, 391, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 768 })
      await expect(source).toBeVisible()
      if (width >= 1024) await expect(source.getByText('GitHub')).toBeVisible()
      const blocked = await header.locator('a, button').evaluateAll((controls) =>
        controls
          .filter((el) => {
            const { x, y, width, height } = el.getBoundingClientRect()
            const target = document.elementFromPoint(x + width / 2, y + height / 2)
            return x < 0 || x + width > innerWidth + 1 || !el.contains(target)
          })
          .map((el) => el.getAttribute('aria-label') || el.textContent),
      )
      expect.soft(blocked, language + ' at ' + width).toEqual([])
    }
  }
  await source.focus()
  await page.keyboard.press('Tab')
  await expect(header.getByRole('button', { name: '导入' })).toBeFocused()
  await header.getByRole('button', { name: '导出' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('shared links describe both media types and serve a full-size card under the Pages base', async ({
  page,
}) => {
  await page.goto('./')
  const meta = (field: string) => page.locator(`meta[property="${field}"], meta[name="${field}"]`)
  await expect(meta('og:title')).toHaveAttribute('content', /audio and video/i, { timeout: 2000 })
  await expect(meta('og:url')).toHaveAttribute('content', site)
  await expect(meta('og:image:alt')).toHaveAttribute('content', /WordCut/)
  await expect(meta('twitter:card')).toHaveAttribute('content', 'summary_large_image')
  const image = await meta('og:image').getAttribute('content')
  expect(image).toBe(site + 'wordcut-social.png')
  await expect(meta('twitter:image')).toHaveAttribute('content', image!)
  const dimensions = await page.evaluate(async (src) => {
    const card = new Image()
    card.src = new URL(src).pathname
    await card.decode()
    return [card.naturalWidth, card.naturalHeight]
  }, image!)
  expect(dimensions).toEqual([1280, 640])
  await expect(meta('og:image:width')).toHaveAttribute('content', '1280')
  await expect(meta('og:image:height')).toHaveAttribute('content', '640')
})
