import { defineConfig, devices } from '@playwright/test';

// The e2e run starts its own server pair on separate ports and WITHOUT an API key,
// so it always exercises the template (no-AI) fallback.
const WEB_PORT = 5174;
const API_PORT = 8788;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npx concurrently -k "npm run start -w @bugreplay/server" "npm run dev -w @bugreplay/web -- --port ${WEB_PORT} --strictPort"`,
    url: `http://localhost:${WEB_PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { API_PORT: String(API_PORT), OPENROUTER_API_KEY: '' },
  },
});
