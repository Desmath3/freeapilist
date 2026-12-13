import { defineConfig } from "@playwright/test"

const port = Number(process.env.PLAYWRIGHT_PORT ?? 4433)
const baseURL = `http://127.0.0.1:${port}`
const browsers =
  process.env.CROSS_BROWSER === "true"
    ? (["chromium", "firefox", "webkit"] as const)
    : (["chromium"] as const)

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  forbidOnly: !!process.env.CI,
  workers: 2,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: browsers.map((browserName) => ({
    name: browserName,
    use: { browserName },
    // Full-catalog axe scans and multi-page flows exceed 30s on hosted runners.
    timeout: process.env.CI || browserName === "webkit" ? 120_000 : undefined,
  })),
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --ignore-lock`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
