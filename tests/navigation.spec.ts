import { expect, test, type Page } from "@playwright/test"

const shortcuts = (page: Page) => page.locator("#shortcuts [data-pin-link]:visible")
const rows = (page: Page) => page.locator("#categories [data-category]:visible")

async function expectPageToFit(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.documentElement
        return root.scrollWidth - root.clientWidth
      }),
    )
    .toBeLessThanOrEqual(1)
}

test("desktop category links show only six pins and navigate to the chosen category", async ({
  page,
}) => {
  await page.goto("/")
  await expect(page.locator("#menu")).toBeHidden()
  await expect(page.locator("#sidebar")).toBeInViewport()
  await expect(shortcuts(page)).toHaveCount(6)
  await page.getByRole("link", { name: "Weather", exact: true }).click()
  await expect(page).toHaveURL(/\/category\/weather\/$/)
  await expect(page.getByRole("heading", { name: "Weather APIs" })).toBeVisible()
  await expect(page.locator('[data-pin-link="weather"]')).toHaveAttribute("aria-current", "page")
  await page.getByRole("searchbox").fill("Open-Meteo GET /v1/forecast")
  await expect(page.locator('[data-api="open-meteo"]')).toBeVisible()
  await page.getByRole("searchbox").fill("Frankfurter")
  await expect(page.getByRole("heading", { name: "No matches" })).toBeVisible()
  await expectPageToFit(page)
})

test("cancel keeps six pins, replacement preserves the slot, and unpinning frees it", async ({
  page,
}) => {
  await page.goto("/")
  const initial = await shortcuts(page).allTextContents()
  expect(initial).toHaveLength(6)
  expect(initial).toContain("Weather")
  await page.getByRole("link", { name: "Edit quick access" }).click()
  await expect(page).toHaveURL(/\/categories\/$/)
  const pinBooks = page.getByRole("button", { name: "Pin Books", exact: true })
  const dialog = page.getByRole("dialog", { name: "Replace a shortcut" })
  await pinBooks.click()
  await expect(dialog).toContainText("Books")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
  await expect(shortcuts(page)).toHaveText(initial)
  await pinBooks.click()
  await dialog.getByRole("button", { name: "Weather" }).click()
  const replaced = initial.map((name) => (name === "Weather" ? "Books" : name))
  await expect(shortcuts(page)).toHaveText(replaced)
  await page.reload()
  await expect(shortcuts(page)).toHaveText(replaced)
  await page.getByRole("button", { name: "Pinned", exact: true }).click()
  await expect(rows(page).locator("a")).toHaveText(replaced)
  await page.getByRole("button", { name: "Unpin Books", exact: true }).click()
  await expect(rows(page)).toHaveCount(5)
  await expect(shortcuts(page)).toHaveCount(5)
  await page.getByRole("button", { name: "By topic" }).click()
  await page.getByRole("button", { name: "Pin Weather", exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole("link", { name: "Done" }).click()
  await expect(page).toHaveURL("/")
  await expect(shortcuts(page)).toHaveCount(6)
  await expect(shortcuts(page).last()).toHaveText("Weather")
})

test("empty pins persist and category keyword searches work independently", async ({ page }) => {
  await page.goto("/categories/")
  await page.getByRole("button", { name: "Pinned", exact: true }).click()
  const unpin = page.getByRole("button", { name: /^Unpin / })
  for (let i = 0; i < 6; i++) await unpin.first().click()
  await expect(page.locator("#no-categories")).toContainText("No pins yet")
  await page.reload()
  await expect(shortcuts(page)).toHaveCount(0)
  const search = page.getByRole("searchbox", { name: "Find a category" })
  await search.fill("payments")
  await expect(rows(page).locator("a")).toHaveText(["Finance"])
  await page.getByRole("button", { name: "Pin Finance", exact: true }).click()
  await expect(shortcuts(page)).toHaveText(["Finance"])
  await search.fill("zzz-no-such-category")
  await expect(page.locator("#no-categories")).toHaveText("No matching categories.")
  await search.clear()
  await page.getByRole("button", { name: "A–Z" }).click()
  const names = await rows(page).locator("a").allTextContents()
  expect(names.length).toBeGreaterThan(6)
  expect(names).toEqual([...names].sort(new Intl.Collator("en").compare))
})

test("hundreds of categories remain searchable without expanding Quick access", async ({
  page,
}) => {
  // Add real row and shortcut markup after parsing, before the deferred client reads the DOM.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive" || location.pathname !== "/categories/") return
      const template = document.querySelector<HTMLElement>("[data-category]")!
      const shortcut = document.querySelector<HTMLAnchorElement>("[data-pin-link]")!
      const group = document.createDocumentFragment()
      const links = document.createDocumentFragment()
      for (let i = 0; i < 500; i++) {
        const slug = "fixture-" + i
        const name = "Sample topic " + String(i).padStart(3, "0")
        const row = template.cloneNode(true) as HTMLElement
        row.dataset.category = slug
        row.dataset.keywords = "stress fixture"
        row.querySelector("button")!.dataset.pin = slug
        const label = row.querySelector("a")!
        label.href = "/category/" + slug + "/"
        label.textContent = name
        group.append(row)
        const link = shortcut.cloneNode(false) as HTMLAnchorElement
        link.hidden = true
        link.dataset.pinLink = slug
        link.href = label.href
        link.textContent = name
        links.append(link)
      }
      template.parentElement!.append(group)
      shortcut.parentElement!.append(links)
    })
  })
  await page.goto("/categories/")
  await expect(shortcuts(page)).toHaveCount(6)
  await page.getByRole("button", { name: "A–Z" }).click()
  const search = page.getByRole("searchbox")
  await search.fill("stress fixture")
  await expect(rows(page)).toHaveCount(500)
  await search.fill("Sample topic 499")
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole("button", { name: "Pin Sample topic 499" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Weather" }).click()
  await page.reload()
  await expect(shortcuts(page)).toHaveCount(6)
  await expect(shortcuts(page).first()).toHaveText("Sample topic 499")
  await page.getByRole("button", { name: "Pinned", exact: true }).click()
  await expect(rows(page)).toHaveCount(6)
  await expect(rows(page).first().locator("a")).toHaveText("Sample topic 499")
  await expectPageToFit(page)
})

test("phone drawer manages focus, dismissal, navigation and resizing to desktop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  const menu = page.locator("#menu")
  const sidebar = page.locator("#sidebar")
  const close = page.getByRole("button", { name: "Close navigation" })
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute("aria-expanded", "false")
  await expectPageToFit(page)
  await menu.click()
  await expect(close).toBeFocused()
  await expect(sidebar).toBeInViewport()
  await expect(menu).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator("#main")).toHaveJSProperty("inert", true)
  await page.keyboard.press("Escape")
  await expect(menu).toBeFocused()
  await expect(menu).toHaveAttribute("aria-expanded", "false")
  await expect(page.locator("#main")).toHaveJSProperty("inert", false)
  await menu.click()
  await close.click()
  await expect(menu).toBeFocused()
  await menu.click()
  await sidebar.getByRole("link", { name: "All categories" }).click()
  await expect(page).toHaveURL(/\/categories\/$/)
  await expect(menu).toHaveAttribute("aria-expanded", "false")
  await expectPageToFit(page)
  await menu.click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(menu).toBeHidden()
  await expect(page.locator("#main")).toHaveJSProperty("inert", false)
  await expect(page.locator(".topbar")).toHaveJSProperty("inert", false)
  await expect(shortcuts(page)).toHaveCount(6)
  await page.getByRole("searchbox").fill("weather")
  await expect(rows(page).locator("a")).toHaveText(["Weather"])
})

for (const width of [844, 1180]) {
  test(`sidebar links remain reachable at ${width} × 350 without scrolling the page`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 350 })
    await page.goto("/")
    if (width < 901) await page.getByRole("button", { name: "Open navigation" }).click()
    const sidebar = page.locator("#sidebar")
    const last = shortcuts(page).last()
    await expect(sidebar).toBeInViewport()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport({ ratio: 0.8 })
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    await expectPageToFit(page)
    const destination = await last.getAttribute("href")
    await last.click()
    await expect(page).toHaveURL(destination!)
    await expect(page.locator("#main h1")).toBeVisible()
  })
}
test("closing the mobile drawer restores the previous catalog position", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 })
  await page.goto("/")
  await page.evaluate(() => window.scrollTo(0, 880))
  await page.getByRole("button", { name: "Open navigation" }).click()
  await page.getByRole("button", { name: "Close navigation" }).click()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(880)
})
