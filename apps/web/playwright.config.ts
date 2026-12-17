import { defineConfig } from "@playwright/test";

// The browser tests drive the built server and web UI in Chromium's headless
// shell. They need the server package built (npm run -w apps/server build)
// and the shell installed (npx playwright install --only-shell chromium).
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  forbidOnly: process.env.CI !== undefined,
  // Fixed rather than a share of the cores, so a local run matches CI's, and
  // small, since load slows the pages these tests time. Each worker starts the
  // servers its files ask for (e2e/fixtures.ts), so a test file must not rely
  // on state another file leaves behind.
  workers: 2,
  reporter: "list",
  timeout: 60_000,
  // Web-first assertions wait up to 15 seconds rather than Playwright's
  // default 5: under machine load a page can take longer than 5 seconds to
  // settle. An assertion still passes the moment its condition holds.
  expect: { timeout: 15_000 },
  use: {
    browserName: "chromium",
    trace: "retain-on-failure",
  },
});
