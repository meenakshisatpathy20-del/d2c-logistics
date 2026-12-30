import { defineConfig, devices } from "@playwright/test";

/**
 * UI checks: progressive disclosure on /track, the demo sign-ins, brand contrast, the vendor's offline
 * queue, with axe-core (WCAG 2.1 A/AA) on each screen. Runs against a running site:
 *   API on 4000 and the website on 3100 (pnpm start -p 3100), or set E2E_BASE_URL to the live site.
 *   pnpm test:ui
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    trace: "off",
    // The pre-installed browser, when one is given.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [
    // A low-cost Android phone screen: the customer and vendor views are built for this size.
    { name: "phone", use: { ...devices["Desktop Chrome"], viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true } },
  ],
});
