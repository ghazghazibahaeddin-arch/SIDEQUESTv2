import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

const headlessShellPath = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const hasPreinstalledHeadless = fs.existsSync(headlessShellPath);

const externalBaseUrl = process.env.PLAYWRIGHT_BASE_URL?.trim();

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: externalBaseUrl || 'http://127.0.0.1:3000',
    headless: true,
    launchOptions: {
      ...(hasPreinstalledHeadless ? { executablePath: headlessShellPath } : {}),
      args: ['--no-sandbox', '--no-zygote', '--disable-dev-shm-usage', '--disable-gpu'],
    },
    trace: 'retain-on-failure',
  },
  ...(externalBaseUrl
    ? {}
    : {
        webServer: {
          command: 'NODE_ENV=production PORT=3000 npx next start -p 3000 -H 127.0.0.1',
          url: 'http://127.0.0.1:3000',
          reuseExistingServer: true,
          timeout: 120_000,
        },
      }),
});
