import { expect, test } from "@playwright/test"

test("a maintainer confirms permission before requesting an invitation", async ({ page }) => {
  const origin = "https://invite.freeapilist.dev"
  let sent = ""
  await page.route(origin + "/**", async (route) => {
    const request = route.request()
    if (request.url() === origin + "/health") {
      return route.fulfill({
        json: { accepting: true },
        headers: { "Access-Control-Allow-Origin": "*" },
      })
    }
    expect(request.url()).toBe(origin + "/request")
    expect(request.method()).toBe("POST")
    sent = request.postData() || ""
    return route.fulfill({ contentType: "text/html", body: "Confirm your request" })
  })
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto("/submit/#invitation")
  const submit = page.getByRole("button", { name: "Request invitation" })
  await expect(submit).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.getByLabel("API name").fill("Example API")
  await page.getByLabel("Official documentation URL").fill("https://example.org/docs")
  await page.getByLabel("Business email").fill("dev@example.org")
  await submit.click()
  expect(sent).toBe("")
  await page.getByRole("checkbox", { name: /I want FreeAPIList/ }).check()
  await submit.click()
  await expect(page.locator("body")).toContainText("Confirm your request")
  expect(Object.fromEntries(new URLSearchParams(sent))).toEqual({
    name: "Example API",
    docs: "https://example.org/docs",
    email: "dev@example.org",
    consent: "true",
  })
})
test("the invitation outage does not block GitHub submissions", async ({ page }) => {
  await page.route("https://invite.freeapilist.dev/**", (route) => route.abort())
  await page.goto("/submit/")
  await page.getByText("Get an invitation to list your API").click()
  await expect(page.locator("#availability")).toContainText("paused")
  await expect(page.getByLabel("Business email")).toBeHidden()
  await expect(page.getByRole("link", { name: "Suggest on GitHub" })).toHaveAttribute(
    "href",
    /template=new-api.yml/,
  )
})
