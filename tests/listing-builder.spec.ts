import { AxeBuilder } from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

test("interactive listing builder validates input, fits 320px and pre-fills GitHub PR URL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto("/submit/")

  await page.getByRole("link", { name: "Build listing JSON" }).click()
  const builder = page.locator("#builder")
  await expect(builder).toHaveAttribute("open", "")
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical")
  expect(serious).toEqual([])

  const prLink = page.locator("#builder-pr-link")
  await prLink.click()
  await expect(page.locator("#builder-errors")).toBeVisible()
  await expect(page).toHaveURL(/\/submit\/#builder$/)

  await page.getByLabel("Product title").fill("SunTracker")
  await expect(page.getByLabel("Listing slug")).toHaveValue("suntracker")
  await page.getByLabel("Category").selectOption("science")
  await page.getByLabel("Rate limit (optional)").fill("3000")
  await page.getByLabel("Rate-limit window").selectOption("day")
  await page
    .getByLabel("One-sentence description")
    .fill("Compute sunrise, sunset and solar elevation angles for any coordinate.")
  await page
    .getByLabel("Free access & usage terms")
    .fill("No key required. Public access allows 3,000 requests per day per IP.")
  await page.getByLabel("Reference docs link").fill("https://suntracker.me/docs")
  await page.getByLabel("Example endpoints").fill("GET /v1/sun\nGET /v1/twilight")
  await page.getByLabel("Search tags").fill("solar, sunrise, astronomy")

  await expect(page.locator("#builder-errors")).toBeHidden()
  await expect(page.locator("#builder-filename")).toHaveText("data/apis/suntracker.json")

  const href = await prLink.getAttribute("href")
  expect(href).toBeTruthy()
  const url = new URL(href!)
  expect(url.origin + url.pathname).toBe("https://github.com/freeapilist/freeapilist/new/main")
  expect(url.searchParams.get("filename")).toBe("data/apis/suntracker.json")
  const parsed = JSON.parse(url.searchParams.get("value")!)
  expect(parsed.slug).toBe("suntracker")
  expect(parsed.quota).toEqual({ limit: 3000, period: "day" })
  expect(parsed.endpoints).toEqual(["GET /v1/sun", "GET /v1/twilight"])
  await expect(prLink.locator(".lucide-arrow-up-right")).toBeVisible()
})
