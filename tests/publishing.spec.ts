import { test, expect } from "@playwright/test"

test.describe("static navigation", () => {
  test.use({ javaScriptEnabled: false })

  test("@smoke browse a category and reload an API without JavaScript", async ({ page }) => {
    await page.goto("/")
    await page.getByRole("link", { name: "Weather", exact: true }).click()
    await expect(page).toHaveURL(/\/category\/weather\/$/)
    await page.getByRole("link", { name: "Details for Open-Meteo", exact: true }).click()
    await expect(page).toHaveURL(/\/api\/open-meteo\/$/)
    // Firefox can revalidate the cached HTML on reload.
    expect([200, 304]).toContain((await page.reload())?.status())
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Open-Meteo")
    await expect(page.locator("code").first()).toContainText("GET /v1/forecast")
  })

  test("@smoke missing API deep links return an actual 404", async ({ page }) => {
    const response = await page.goto("/api/_missing_listing_/")
    expect(response?.status()).toBe(404)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page unavailable")
    await expect(page.getByRole("link", { name: "Search the directory" })).toHaveAttribute(
      "href",
      "/",
    )
  })

  test("only external links show the new-tab arrow, including on narrow screens", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.goto("/")
    const license = page.getByRole("link", { name: "Open source MIT license" })
    await expect(license.locator(".lucide-arrow-up-right")).toBeVisible()
    await expect(license).toHaveAccessibleDescription("Opens in a new tab")
    await page.goto("/whats-new/")
    await expect(page.locator(".timeline .lucide-arrow-up-right")).toHaveCount(0)
  })

  test("Parameters and examples opens GitHub and keeps the listing in place", async ({
    page,
    context,
  }) => {
    const docs = "https://github.com/HackerNews/API"
    await context.route(docs, (route) => route.fulfill({ contentType: "text/html", body: "Docs" }))
    await page.goto("/api/hacker-news/")
    const examples = page.getByRole("link", { name: "Parameters and examples" })
    await expect(examples.locator(".lucide-arrow-up-right")).toBeVisible()
    await expect(examples).toHaveAttribute("target", "_blank")
    await expect(examples).toHaveAttribute("rel", /\bnoopener\b/)
    const popup = page.waitForEvent("popup")
    await examples.click()
    await expect(await popup).toHaveURL(docs)
    await expect(page).toHaveURL("/api/hacker-news/")
    await page.getByRole("link", { name: "Submit API" }).click()
    await expect(page).toHaveURL("/submit/")
  })
})

test("links added to a description inherit the external link policy", async ({ page, context }) => {
  await context.route("https://docs.example.org/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Reference" }),
  )
  await page.goto("/api/hacker-news/")
  await page.locator("main").evaluate((main) => {
    main.insertAdjacentHTML(
      "afterbegin",
      '<a href="https://docs.example.org/reference" rel="ugc nofollow"><span>Reference</span></a>',
    )
  })
  const link = page.getByRole("link", { name: "Reference", exact: true })
  const arrow = link.locator(".lucide-arrow-up-right")
  await expect(arrow).toBeVisible()
  await expect(link).toHaveAccessibleDescription("Opens in a new tab")
  const popup = page.waitForEvent("popup")
  await link.locator("span").click()
  await expect(await popup).toHaveURL("https://docs.example.org/reference")
  await expect(page).toHaveURL("/api/hacker-news/")
  expect(await link.evaluate((a) => [...(a as HTMLAnchorElement).relList])).toEqual(
    expect.arrayContaining(["ugc", "nofollow", "noopener"]),
  )
  await expect(arrow).toHaveCount(1)
  await link.evaluate((a) => a.setAttribute("href", "/submit/"))
  await expect(arrow).toHaveCount(0)
  await expect(link).not.toHaveAttribute("target", "_blank")
  await expect(link).toHaveAccessibleDescription("")
})

test("collection to API to provider and contribution links", async ({ page }) => {
  await page.goto("/collections/")
  await page.getByRole("link", { name: /Bike commute planner/ }).click()
  await page.getByRole("link", { name: "Details for Open-Meteo" }).click()
  await expect(page.locator("time")).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}/)
  await expect(page.getByRole("link", { name: /Check provider terms/ })).toHaveAttribute(
    "href",
    "https://open-meteo.com/en/pricing",
  )
  await expect(page.locator("code").first()).toContainText("/v1/forecast")
  await expect(page.getByRole("link", { name: /Edit on GitHub/ })).toHaveAttribute(
    "href",
    "https://github.com/freeapilist/freeapilist/edit/main/data/apis/open-meteo.json",
  )
  const report = await page.getByRole("link", { name: "Report a change" }).getAttribute("href")
  expect(new URL(report!).searchParams.get("listing")).toBe(
    "https://freeapilist.dev/api/open-meteo/",
  )
  await page.getByRole("link", { name: "Submit API" }).click()
  await expect(page.getByRole("link", { name: "Suggest on GitHub" })).toHaveAttribute(
    "href",
    /issues\/new\?template=new-api.yml/,
  )
})

test("filters, private screens and preview hosts stay outside the index", async ({ page }) => {
  for (const route of ["/?q=forecast", "/saved/", "/compare/", "/category/weather/"]) {
    await page.goto(route)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,follow")
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://freeapilist.dev" + route.split("?")[0],
    )
  }
})

test("all primary screens fit a narrow phone without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto("/")
  for (const id of ["open-meteo", "weatherapi", "frankfurter", "github-rest"]) {
    await page.getByRole("searchbox").fill(id)
    await page.locator('[data-compare="' + id + '"]').check()
  }
  for (const route of [
    "/",
    "/api/open-meteo/",
    "/category/weather/",
    "/compare/",
    "/categories/",
    "/collections/",
    "/collections/bike-commute/",
    "/submit/",
    "/whats-new/",
  ]) {
    await page.goto(route)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      route,
    ).toBeLessThanOrEqual(320)
  }
})

test("compact navigation never has its own scrolling area", async ({ page }) => {
  await page.goto("/categories/")
  for (const height of [350, 425, 510, 600, 660, 720, 765, 880]) {
    await page.setViewportSize({ width: 1536, height })
    const dimensions = await page.locator("#sidebar").evaluate((el) => ({
      overflow: getComputedStyle(el).overflowY,
      extra: el.scrollHeight - el.clientHeight,
      shortcuts: el.querySelectorAll("[data-pin-link]:not([hidden])").length,
    }))
    expect(dimensions.overflow).not.toMatch(/auto|scroll/)
    expect(dimensions.extra, String(height)).toBeLessThanOrEqual(1)
    expect(dimensions.shortcuts).toBeLessThanOrEqual(6)
  }
})

test("top bar and mobile drawer expose the Star on GitHub callout without horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto("/")
  const topStar = page.locator("#header").getByRole("link", { name: "Star on GitHub" })
  await expect(topStar).toBeVisible()
  await expect(topStar).toHaveAttribute("href", "https://github.com/freeapilist/freeapilist")
  await expect(topStar.locator(".lucide-arrow-up-right")).toBeVisible()

  for (const width of [901, 960, 1060, 1180, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      String(width),
    ).toBeLessThanOrEqual(width)
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "Open navigation" }).click()
  const drawerStar = page
    .locator("#sidebar .drawer-links")
    .getByRole("link", { name: "Star on GitHub" })
  await expect(drawerStar).toBeVisible()
  await expect(drawerStar).toHaveAttribute("href", "https://github.com/freeapilist/freeapilist")
})
