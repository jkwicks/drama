// End-to-end journeys (Phase 6.6). Run with `npm run e2e`, which builds into
// .next-e2e first. The server (e2e/server.mjs) uses a temporary database and
// a fake TMDB on this machine: no real library, no requests to TMDB.
import { defineConfig, devices } from "@playwright/test";
import { E2E_URL } from "./e2e/paths.mjs";

export default defineConfig({
  testDir: "e2e",
  // One server and one database: tests reset it and run one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "test-results/e2e",
  use: {
    baseURL: E2E_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // The app formats dates on the Mac's calendar (Australia).
    timezoneId: "Australia/Sydney",
    locale: "en-AU",
  },
  projects: [
    // Chromium with the iPhone 13's screen, touch and user agent (owner's choice, 3 Dec 2026: no WebKit download).
    { name: "phone", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: "node e2e/server.mjs",
    url: `${E2E_URL}/manifest.webmanifest`,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
