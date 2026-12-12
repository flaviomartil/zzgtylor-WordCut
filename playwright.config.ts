import { defineConfig } from '@playwright/test'

const executablePath = process.env.WORDCUT_CHROME
const url = 'http://127.0.0.1:4198/WordCut/'

export default defineConfig({
  testDir: './e2e',
  timeout: 180000,
  workers: 1,
  reporter: 'list',
  expect: { timeout: 15000 },
  use: {
    baseURL: url,
    locale: 'en-US',
    actionTimeout: 15000,
    navigationTimeout: 20000,
    channel: executablePath ? undefined : 'chrome',
    launchOptions: { executablePath, args: process.env.CI ? ['--disable-webgpu'] : [] },
    screenshot: 'only-on-failure',
    viewport: { width: 1366, height: 768 },
  },
  webServer: {
    command: 'npm run preview -- --base /WordCut/ --host 127.0.0.1 --port 4198 --strictPort',
    url,
    reuseExistingServer: false,
  },
})
