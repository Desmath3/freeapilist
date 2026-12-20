import { expect, test, type Page } from "@playwright/test"
import { approvalTarget } from "../src/lib/sponsor-checkout"

// Enable only the test page's checkout. All billing and PayPal traffic stays intercepted.
// Even a configured local build must never create an actual subscription during this suite.
async function stubBilling(page: Page, enabled = true) {
  await page.addInitScript((enabled) => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return
      const root = document.querySelector<HTMLElement>("#booking-grid, #receipt")
      if (!root) return
      root.dataset.worker = location.origin
      if (root.dataset.inventory) {
        const inventory = JSON.parse(root.dataset.inventory)
        inventory.enabled = enabled
        root.dataset.inventory = JSON.stringify(inventory)
      }
    })
  }, enabled)
  await page.route("**/checkout", (route) => route.abort())
  await page.route("**/status", (route) => route.abort())
  await page.route("https://*.paypal.com/**", (route) => route.abort())
}
const link = "https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=fixture"
const approval = { approvalUrl: link, reference: "test-reference" }
const liveLink = link.replace("www.sandbox.paypal.com", "www.paypal.com")

test("a paused checkout ignores a stale enabled button even with a configured worker", async ({
  page,
}) => {
  await stubBilling(page, false)
  await page.goto("/sponsor/book/?tier=featured")
  await page.locator("#product").selectOption("open-meteo")
  const submit = page.locator("#continue")
  await expect(submit).toBeDisabled()
  await submit.evaluate((button: HTMLButtonElement) => {
    button.disabled = false
    button.click()
  })
  expect(await page.evaluate(() => sessionStorage.getItem("freeapilist.booking-draft"))).toBeNull()
})

test("approval URLs must match the checkout site's environment", () => {
  const production = "https://freeapilist.dev"
  expect(approvalTarget(liveLink, production)).toBe(liveLink)
  expect(() => approvalTarget(link, production)).toThrow()
  for (const origin of [
    "http://localhost:4578",
    "https://staging.freeapilist.dev",
    "https://freeapilist.dev.example.org",
  ]) {
    expect(approvalTarget(link, origin)).toBe(link)
    expect(() => approvalTarget(liveLink, origin)).toThrow()
  }
  for (const value of [
    "blob:" + liveLink,
    "https://user@www.paypal.com/",
    "https://www.paypal.com:8443/",
  ]) {
    expect(() => approvalTarget(value, production)).toThrow()
  }
})

test("a local checkout rejects a live approval before saving the reference or leaving", async ({
  page,
}) => {
  await stubBilling(page)
  await page.route("**/checkout", (route) =>
    route.fulfill({ json: { ...approval, approvalUrl: liveLink } }),
  )
  await page.goto("/sponsor/book/?tier=featured")
  await page.locator("#product").selectOption("open-meteo")
  await page.locator("#continue").click()
  await expect(page.locator("#checkout-status")).toContainText("Couldn’t open PayPal")
  await expect(page.locator("#continue")).toBeEnabled()
  await expect(page).toHaveURL(/\/sponsor\/book\//)
  expect(
    await page.evaluate(() => sessionStorage.getItem("freeapilist.booking-reference")),
  ).toBeNull()
})

async function stubApprovalReturn(page: Page, destination: string) {
  await page.route(link, (route) => {
    // WebKit cannot fulfill a 302. Navigate back from the intercepted provider page instead.
    if (page.context().browser()?.browserType().name() === "webkit") {
      return route.fulfill({
        contentType: "text/html",
        body: `<script>location.replace(${JSON.stringify(destination)})</script>`,
      })
    }
    return route.fulfill({ status: 302, headers: { Location: destination } })
  })
}

test("a paid receipt requires confirmation from the service, then reflects review and refund status", async ({
  page,
  baseURL,
}) => {
  await stubBilling(page)
  let order, reference
  let status = "pending"
  await page.route("**/checkout", (route) => {
    order = route.request().postDataJSON()
    return route.fulfill({ json: approval })
  })
  await stubApprovalReturn(page, baseURL + "/sponsor/return/?result=success&token=provider-token")
  await page.route("**/status", (route) => {
    reference = route.request().postDataJSON()
    return route.fulfill({ json: { status, until: "2027-02-10" } })
  })
  await page.goto("/sponsor/book/?tier=category&cat=weather")
  await page.locator("#product").selectOption("open-meteo")
  await page.locator("#tagline").fill(" Forecast by location ")
  await page.locator("#continue").click()
  await expect(page.locator("#receipt h1")).toHaveText("Payment received")
  expect(order).toEqual({
    tier: "category",
    category: "weather",
    slug: "open-meteo",
    tagline: "Forecast by location",
  })
  expect(reference).toEqual({ reference: approval.reference })
  await expect(page).toHaveURL(/\/sponsor\/return\/$/)
  await expect(page.locator("#receipt-message")).toContainText("Pending review")
  status = "active"
  await page.locator("#retry").click()
  await expect(page.locator("#receipt-message")).toContainText("2027-02-10 UTC")
  status = "refund_pending"
  await page.reload()
  await expect(page.locator("#receipt h1")).toHaveText("Refund pending")
  status = "refunded"
  await page.locator("#retry").click()
  await expect(page.locator("#receipt h1")).toHaveText("Payment refunded")
})
test("canceling PayPal preserves the selected API and its pitch for a retry", async ({
  page,
  baseURL,
}) => {
  await stubBilling(page)
  await page.route("**/checkout", (route) => route.fulfill({ json: approval }))
  await stubApprovalReturn(page, baseURL + "/sponsor/return/?result=cancel")
  await page.goto("/sponsor/book/?tier=sidebar")
  await page.locator("#product").selectOption("open-meteo")
  await page.locator("#tagline").fill("Forecast by location")
  await expect(page.locator("#due")).toHaveText("$10 USD")
  await page.locator("#continue").click()
  await page.locator("#resume").click()
  await expect(page.locator("#booking-tier")).toHaveValue("sidebar")
  await expect(page.locator("#product")).toHaveValue("open-meteo")
  await expect(page.locator("#tagline")).toHaveValue("Forecast by location")
})
test("canceled checkout offers only fixed local links for recognized draft tiers", async ({
  page,
}) => {
  await page.goto("/sponsor/return/?result=cancel")
  const resume = page.locator("#resume")
  for (const tier of ["category", "featured", "sidebar", "sidebar&extra=invalid", "constructor"]) {
    await page.evaluate((tier) => {
      sessionStorage.setItem(
        "freeapilist.booking-draft",
        JSON.stringify({ tier, slug: "open-meteo" }),
      )
    }, tier)
    await page.goto("/sponsor/return/?result=cancel")
    await expect(page.locator("#receipt h1")).toHaveText("Checkout canceled")
    if (["category", "featured", "sidebar"].includes(tier)) {
      await expect(resume).toBeVisible()
      await expect(resume).toHaveAttribute("href", "/sponsor/book/?tier=" + tier)
    } else {
      await expect(resume).toBeHidden()
      await expect(resume).toHaveAttribute("href", "/sponsor/book/")
    }
  }
})
test("a last-slot race and an unexpected approval destination both keep the buyer on site", async ({
  page,
}) => {
  await stubBilling(page)
  await page.goto("/sponsor/book/?tier=featured")
  await page.locator("#product").selectOption("open-meteo")
  await expect(page.locator("#due")).toHaveText("$5 USD")
  await page.route("**/checkout", (route) => route.fulfill({ status: 409 }))
  await page.locator("#continue").click()
  await expect(page.locator("#checkout-status")).toContainText("no longer available")
  await page.route("**/checkout", (route) =>
    route.fulfill({ json: { ...approval, approvalUrl: "https://www.paypal.com.example.org/" } }),
  )
  await page.locator("#continue").click()
  await expect(page.locator("#checkout-status")).toContainText("Couldn’t open PayPal")
  await expect(page.locator("#product")).toBeEnabled()
  await expect(page).toHaveURL(/\/sponsor\/book\//)
})
