import { defineConfig } from "@playwright/test";

// Visual parity: the same screens are rendered in WebKit (the engine behind the macOS webview)
// and Chromium (the engine behind WebView2 on Windows), then compared. See tests/visual.

const port = 1421;

export default defineConfig({
  testDir: "./tests/visual",
  outputDir: "./test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1040, height: 700 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "America/New_York",
  },
  webServer: {
    command: "npm run build && npm run preview",
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    {
      name: "chromium",
      testMatch: /(capture|behaviour)\.spec\.ts/,
      use: { browserName: "chromium" },
    },
    { name: "webkit", testMatch: /(capture|behaviour)\.spec\.ts/, use: { browserName: "webkit" } },
    // Runs after both captures and compares them.
    { name: "parity", testMatch: /parity\.spec\.ts/, dependencies: ["chromium", "webkit"] },
    // Pictures for the README, at twice the resolution: `npm run screenshots`.
    {
      name: "screenshots",
      testMatch: /readme\.spec\.ts/,
      use: { browserName: "webkit", deviceScaleFactor: 2 },
    },
  ],
});
