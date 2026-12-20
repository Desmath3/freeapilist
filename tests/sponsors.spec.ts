import { expect, test } from "@playwright/test"

test("promotions stay outside organic controls, and browsing history restores the query", async ({
  page,
}) => {
  await page.goto("/")
  const strip = page.locator("#featured")
  await expect(strip).toBeVisible()
  await expect(strip.locator("[data-api],[data-compare],[data-save]")).toHaveCount(0)
  await expect(page.locator("#results [data-api]").first()).toBeInViewport({ ratio: 0.99 })
  await page.locator("#sort").selectOption("az")
  await expect(strip).toBeVisible()
  await page.locator("#search").fill("Open-Meteo GET /v1/forecast")
  await expect(strip).toBeHidden()
  await page.locator("#no-key").check()
  await page.getByRole("link", { name: "Details for Open-Meteo" }).click()
  // Firefox can resolve the click before the detail document commits to history.
  await page.waitForURL("**/api/open-meteo/")
  await page.goBack()
  await page.waitForURL((url) => url.pathname === "/")
  await expect(page.locator("#search")).toHaveValue("Open-Meteo GET /v1/forecast")
  await expect(page.locator("#no-key")).toBeChecked()
  await expect(page.locator("#results article:visible")).toHaveCount(1)
  await page.locator("#reset").click()
  await expect(strip).toBeVisible()
  await page.locator("#commercial").check()
  await expect(strip).toBeHidden()
})
test("availability reflects the catalog and the three configured USD tiers", async ({
  page,
  request,
}) => {
  const inventory = await (await request.get("/api/v1/sponsorships.json")).json()
  const apis = await (await request.get("/api/v1/apis.json")).json()
  const n = new Set(apis.map((a: { category: string }) => a.category)).size
  await page.goto("/sponsor/")
  await expect(page.locator('.primary a[aria-current="page"]')).toHaveText("Sponsor")
  for (const [tier, price, cap] of [
    ["category", 1, n],
    ["featured", 5, 3],
    ["sidebar", 10, 1],
  ] as const) {
    const card = page.locator('[data-tier="' + tier + '"]')
    await expect(card.locator(".price strong")).toHaveText("$" + price)
    if (inventory.available[tier] > 0) {
      if (inventory.checkoutEnabled) {
        await expect(card.locator(".inventory")).toContainText(
          inventory.available[tier] + " of " + cap,
        )
      } else {
        await expect(card.locator(".inventory")).toContainText("Preview only")
        await expect(card.locator("a")).toContainText("Preview")
      }
      await expect(card.locator("a")).toHaveAttribute("href", "/sponsor/book/?tier=" + tier)
    } else await expect(card.locator("button")).toBeDisabled()
  }
  await expect(page.locator("main")).not.toContainText("Express")
})
test("paused sponsorships keep all three previews and free submissions open without billing", async ({
  page,
  request,
}) => {
  const inventory = await (await request.get("/api/v1/sponsorships.json")).json()
  test.skip(inventory.checkoutEnabled, "Requires the default preview build")
  const billing: string[] = []
  await page.route(/\/checkout$|paypal\.com\//, (route) => {
    billing.push(route.request().url())
    return route.abort()
  })
  await page.goto("/sponsor/")
  await expect(page.locator("main .page-intro")).toContainText("Checkout is paused")
  await expect(page.locator("main .page-intro a")).toHaveAttribute("href", "/submit/")
  for (const [tier, price] of [
    ["category", "$1"],
    ["featured", "$5"],
    ["sidebar", "$10"],
  ]) {
    await page.goto("/sponsor/book/?tier=" + tier + "&cat=weather")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Preview a placement")
    await page.locator("#product").selectOption("open-meteo")
    await page.locator("#tagline").fill("Forecast by location")
    await expect(page.locator("#sample-product")).toContainText("Forecast by location")
    await expect(page.locator(".total")).toContainText("Monthly price")
    await expect(page.locator("#due")).toHaveText(price + " USD")
    await expect(page.locator(".summary-panel")).not.toContainText(/Due today|Billing starts today/)
    await expect(page.locator("#continue")).toBeDisabled()
    await expect(page.locator("#checkout-status")).toContainText("paused")
    await page.locator("#booking").evaluate((form: HTMLFormElement) => form.requestSubmit())
    await expect(page.locator("#continue")).toBeDisabled()
    await expect(page.locator("#booking .helper a")).toHaveAttribute("href", "/submit/")
  }
  expect(billing).toEqual([])
})
test("category checkout limits API choices, shows the correct amount, and respects the payment switch", async ({
  page,
  request,
}) => {
  const inventory = await (await request.get("/api/v1/sponsorships.json")).json()
  await page.goto("/category/weather/")
  const invitation = page.locator('main a[href*="/sponsor/book/"]')
  if (!(await invitation.count())) return
  await page.locator("#search").fill("forecast")
  await expect(invitation).toBeHidden()
  await page.locator("#reset").click()
  await invitation.click()
  await expect(page.locator("#booking-category")).toHaveValue("weather")
  await expect(page.locator("#product option[value=github-rest]")).toHaveCount(0)
  await page.locator("#product").selectOption("open-meteo")
  await page.locator("#tagline").fill("A <b>forecast</b> for your hike")
  await expect(page.locator("#sample-product")).toContainText("<b>forecast</b>")
  await expect(page.locator("#sample-product")).toContainText("10,000 / day")
  await expect(page.locator(".total")).toContainText("$1 USD")
  if (!inventory.checkoutEnabled) await expect(page.locator("#continue")).toBeDisabled()
})
test("checkout return never trusts a successful redirect and removes provider parameters", async ({
  page,
}) => {
  await page.goto("/sponsor/return/?result=success&subscription_id=demo&token=test")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payment unconfirmed")
  await expect(page).toHaveURL(/\/sponsor\/return\/$/)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow")
  await page.goto("/sponsor/return/?result=cancel")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Checkout canceled")
})
test("sponsorship pages and the free submission path fit mobile and desktop", async ({ page }) => {
  for (const width of [320, 390, 768, 1280, 1440, 1536]) {
    await page.setViewportSize({ width, height: 850 })
    for (const path of [
      "/",
      "/sponsor/",
      "/sponsor/book/?tier=featured",
      "/sponsor/book/?tier=category",
      "/sponsor/return/",
      "/submit/",
    ]) {
      await page.goto(path)
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path + " at " + width,
      ).toBeLessThanOrEqual(width)
    }
  }
  await expect(page.getByRole("link", { name: "Suggest on GitHub" })).toBeVisible()
  await expect(page.locator('main a[href="/sponsor/"]')).toBeVisible()
})
