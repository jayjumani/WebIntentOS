import { defineConfig, devices } from '@playwright/test';

const existingLocalServer = process.env.PLAYWRIGHT_EXISTING_LOCAL_SERVER === '1';

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL: existingLocalServer ? 'http://127.0.0.1:3000' : 'http://127.0.0.1:3214',
    ...devices['Desktop Chrome'],
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : undefined,
  },
  webServer: existingLocalServer
    ? undefined
    : {
        command: 'npm run dev -- --hostname 127.0.0.1 --port 3214',
        url: 'http://127.0.0.1:3214',
        reuseExistingServer: false,
        env: {
          NEXT_PUBLIC_SUPABASE_URL: '',
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
          SUPABASE_SECRET_KEY: '',
          SUPABASE_DB_URL: '',
        },
        timeout: 120000,
      },
});
