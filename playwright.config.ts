import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/servers.cjs',
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: 'http://127.0.0.1:5197',
    channel: process.env.PW_CHANNEL || undefined,
  },
})
