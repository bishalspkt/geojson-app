import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4173);
const CI = !!process.env.CI;
// The embed test plays a public website that loads the SDK from this machine,
// which Chrome otherwise blocks as access to the local network.
const ARGS = ['--disable-features=LocalNetworkAccessChecks'];

/**
 * Browser smoke tests against the production build (`npm run build` first).
 * Every third-party host is stubbed (e2e/fixtures.ts), so a failure means our
 * build changed, not the network.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 2,
  forbidOnly: CI,
  // No retries: a flaky smoke test is a bug to fix, not to hide.
  retries: 0,
  // CI draws the map without a graphics card, two tests at a time: opening a story has taken from 5 to 33 seconds there.
  timeout: CI ? 90_000 : 40_000,
  expect: { timeout: CI ? 30_000 : 10_000 },
  reporter: CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    // Locally: your installed Chrome. CI: Playwright's Chromium with software WebGL.
    channel: CI ? undefined : 'chrome',
    launchOptions: { args: CI ? [...ARGS, '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ARGS },
  },
  webServer: {
    // --bypass-lock: Vite allows one preview server per folder, and you may have one open.
    command: `npm run preview -- --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
