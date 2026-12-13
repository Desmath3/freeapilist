import { expect, test } from "@playwright/test"
import { resolve } from "node:path"

test("standalone receipt preview resumes only known placements", async ({ page }) => {
  const preview = "https://mockup.invalid/"
  await page.route(preview, (request) =>
    request.fulfill({ path: resolve("docs/mockup/index.html"), contentType: "text/html" }),
  )
  await page.goto(preview + "#/receipt/constructor/")
  await expect(page.getByRole("heading", { name: "Page unavailable" })).toBeVisible()
  await page.goto(preview + "#/book/constructor/")
  await expect(page.getByRole("heading", { name: "This placement is unavailable" })).toBeVisible()
  for (const tier of ["featured", "category", "sidebar"]) {
    const path = "#/book/" + tier + "/"
    await page.goto(preview + path)
    await expect(page.locator("#booking")).toBeVisible()
    await page.goto(preview + "#/receipt/canceled/")
    await expect(page.getByRole("link", { name: "Resume checkout" })).toHaveAttribute("href", path)
  }
})
