import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir:'tests/e2e',
  use:{baseURL:process.env.AP_TEST_URL ?? 'http://127.0.0.1:4173/', launchOptions:{ executablePath:process.env.AP_CHROMIUM }},
  webServer:process.env.AP_TEST_URL ? undefined : {command:'python -m http.server 4173 --bind 127.0.0.1 --directory dist',url:'http://127.0.0.1:4173',reuseExistingServer:true},
})
