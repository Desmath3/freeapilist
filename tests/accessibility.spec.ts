import { AxeBuilder } from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"

// WebKit on macOS uses Option+Tab to include links and checkboxes in keyboard navigation.
const tabKey = (browser: string) =>
  browser === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab"

async function checkAccessibility(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  const failures = violations
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, impact, helpUrl, nodes }) => ({
      id,
      impact,
      helpUrl,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    }))
  expect(failures, `Accessibility failures at ${page.url()}`).toEqual([])
}

test("@smoke directory passes serious and critical axe checks", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("searchbox")).toBeVisible()
  await expect(page.locator("#results article:visible")).toHaveCount(12)
  await checkAccessibility(page)
})

test("tablet category supports keyboard navigation and accessible filters", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName)
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto("/category/weather/")
  await page.keyboard.press(tab)
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("main")).toBeFocused()
  await page.keyboard.press("Control+k")
  await expect(page.getByRole("searchbox")).toBeFocused()
  await page.keyboard.press(tab)
  const keyless = page.getByRole("checkbox", { name: "No API key", exact: true })
  await expect(keyless).toBeFocused()
  await page.keyboard.press("Space")
  await expect(keyless).toBeChecked()
  await checkAccessibility(page)
})

test("@smoke mobile API details and keyboard-operated navigation", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/api/open-meteo/")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Open-Meteo")
  await checkAccessibility(page)
  const menu = page.getByRole("button", { name: "Open navigation" })
  await menu.press("Enter")
  await expect(page.getByRole("button", { name: "Close navigation" })).toBeFocused()
  await checkAccessibility(page)
  await page.keyboard.press(`Shift+${tab}`)
  const first = page.locator("#sidebar .brand")
  await expect(first).toBeFocused()
  await page.keyboard.press(`Shift+${tab}`)
  await expect(page.locator("#sidebar .drawer-links .git")).toBeFocused()
  await page.keyboard.press(tab)
  await expect(first).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toBeFocused()
})

for (const route of ["/saved/", "/compare/"]) {
  test(`populated ${route} passes serious and critical axe checks`, async ({ page }) => {
    await page.goto("/api/open-meteo/")
    await page.getByRole("button", { name: "Save Open-Meteo" }).click()
    await page.getByRole("checkbox", { name: "Compare", exact: true }).check()
    await page.goto(route)
    await expect(
      page.getByRole("main").getByRole("heading", {
        name: "Open-Meteo",
        exact: true,
        level: route === "/compare/" ? 2 : 3,
      }),
    ).toBeVisible()
    await checkAccessibility(page)
  })
}
