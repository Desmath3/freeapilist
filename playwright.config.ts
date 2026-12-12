import { defineConfig } from "@playwright/test"

const baseURL = "http://127.0.0.1:4433"

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  forbidOnly: !!process.env.CI,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 4433 --ignore-lock",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
})
