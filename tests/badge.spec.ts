import { AxeBuilder } from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

const alt = "Listed on FreeAPIList"
const image = "https://freeapilist.dev/badges/listed.svg"

function snippets(slug: string) {
  const listing = `https://freeapilist.dev/api/${slug}/`
  return {
    Markdown: `[![${alt}](${image})](${listing})`,
    HTML: `<a href="${listing}"><img src="${image}" alt="${alt}" width="190" height="32"></a>`,
  }
}

test("badge is a self-contained, accessible SVG", async ({ request }) => {
  const response = await request.get("/badges/listed.svg")
  expect(response.ok()).toBe(true)
  expect(response.headers()["content-type"]).toContain("image/svg+xml")
  const svg = await response.text()
  expect(svg).toContain('role="img" aria-labelledby="title"')
  expect(svg).toContain(`<title id="title">${alt}</title>`)
  expect(svg).not.toMatch(/<(script|image|foreignObject|style)\b|\bhref=|\bon\w+=|url\(/i)
})

test("@smoke copy both badge formats using the keyboard", async ({ page }) => {
  // Exercise the Clipboard API without changing the machine's clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text: string) {
          document.body.dataset.copied = text
        },
      },
    })
  })
  await page.goto("/api/open-meteo/?ref=local#example")
  const badge = page.locator("#badge")
  const preview = badge.getByRole("img", { name: alt })
  await expect(preview).toBeVisible()
  await expect(preview).toHaveJSProperty("naturalWidth", 190)
  await expect(badge.getByRole("textbox")).toHaveCount(0)
  await badge.locator("summary").press("Enter")
  for (const [format, code] of Object.entries(snippets("open-meteo"))) {
    await badge.getByRole("button", { name: "Copy " + format }).press("Enter")
    await expect(page.locator("body")).toHaveAttribute("data-copied", code)
    await expect(badge.getByRole("status")).toHaveText(format + " copied.")
  }
  const results = await new AxeBuilder({ page }).include("#badge").analyze()
  expect(results.violations).toEqual([])
})

test("a clipboard denial selects the complete snippet for manual copying", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) },
    })
  })
  await page.goto("/api/frankfurter/")
  const badge = page.locator("#badge")
  await badge.locator("summary").click()
  await badge.getByRole("button", { name: "Copy HTML" }).click()
  const field = badge.getByRole("textbox", { name: "HTML" })
  await expect(field).toBeFocused()
  await expect(field).toHaveJSProperty("selectionStart", 0)
  await expect(field).toHaveJSProperty("selectionEnd", snippets("frankfurter").HTML.length)
  await expect(badge.getByRole("status")).toContainText("HTML selected")
})

test("a direct mobile badge link lands below the sticky header", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/api/open-meteo/#badge")
  await page.evaluate(() => document.fonts.ready)
  const summary = page.locator("#badge summary")
  await expect(summary).toBeInViewport({ ratio: 1 })
  const headerBottom = await page
    .locator("#header")
    .evaluate((el) => el.getBoundingClientRect().bottom)
  expect(await summary.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
    headerBottom,
  )
})

test.describe("badge without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 720 } })

  test("both snippets are available on a narrow phone", async ({ page }) => {
    await page.goto("/api/github-rest/")
    const badge = page.locator("#badge")
    await badge.locator("summary").click()
    await expect(badge.getByRole("button")).toHaveCount(0)
    for (const [format, code] of Object.entries(snippets("github-rest"))) {
      const field = badge.getByRole("textbox", { name: format })
      await expect(field).toBeVisible()
      await expect(field).toHaveJSProperty("readOnly", true)
      await expect(field).toHaveValue(code)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })
})
