import { defineConfig } from '@playwright/test';

const PORT = 4180;

export default defineConfig({
  // Each test has its own merchant account, so tests run in parallel safely.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 15_000,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [
    // Checkout's contract tests run first: they write the pact file that TC-37 verifies.
    { name: 'consumer', testDir: './consumer', testMatch: '**/*.pact.ts' },
    { name: 'api', testDir: './tests', dependencies: ['consumer'] },
  ],
  webServer: {
    command: 'npm start',
    url: `http://localhost:${PORT}/health`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
});
