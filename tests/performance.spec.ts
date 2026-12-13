import { expect, test } from "@playwright/test"

// Observations from a fresh browser context and the local static preview.
// Keep these separate from performance budgets until comparable CI data exists.
for (const route of ["/", "/category/weather/", "/api/open-meteo/"]) {
  test(`@performance initial load of ${route}`, async ({ page, browserName }, testInfo) => {
    const response = await page.goto(route)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    const metrics = await page.evaluate(async () => {
      await document.fonts.ready
      const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[]
      const [paint] = performance.getEntriesByName("first-contentful-paint", "paint")
      return {
        firstByteMs: nav?.responseStart ?? null,
        domContentLoadedMs: nav?.domContentLoadedEventEnd ?? null,
        loadMs: nav?.loadEventEnd ?? null,
        firstContentfulPaintMs: paint?.startTime ?? null,
        htmlBytes: nav?.decodedBodySize ?? null,
        domElements: document.getElementsByTagName("*").length,
      }
    })
    const report = JSON.stringify({ browserName, route, ...metrics })
    console.log(report)
    await testInfo.attach("navigation.json", { body: report, contentType: "application/json" })
  })
}
