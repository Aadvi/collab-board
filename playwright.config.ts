import { defineConfig } from "@playwright/test";
import { E2E_PORT } from "./e2e/ports";

/**
 * Browser tests: several real browsers editing one board through a local copy
 * of the production server (`wrangler dev` serving the built client).
 * Run with `npm run e2e`, which builds the client first.
 */
export default defineConfig({
  testDir: "e2e",
  // Tests start their own servers and many browser contexts; run them one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    browserName: "chromium",
    viewport: { width: 1100, height: 700 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `node e2e/server.mjs ${E2E_PORT}`,
    url: `http://localhost:${E2E_PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
