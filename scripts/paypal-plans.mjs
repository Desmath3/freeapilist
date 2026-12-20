// Offline by default. Provision merchant catalog entries and optionally the app webhook.
// It has no buyer, subscription, or payment operations.
import project from "../src/lib/project.json" with { type: "json" }
import { tierIds, tiers } from "../src/lib/sponsor-config.ts"
import { readSnapshot } from "../src/lib/sponsor-inventory.ts"
import { assertPlan } from "../workers/sponsor-webhook/paypal.ts"

const product = { name: "FreeAPIList sponsorships", type: "SERVICE" }
export function planDefinitions(productId = undefined) {
  return tierIds.map((tier) => ({
    ...(productId ? { product_id: productId } : {}),
    name: "FreeAPIList · " + tiers[tier].name,
    status: "ACTIVE",
    billing_cycles: [
      {
        frequency: { interval_unit: "MONTH", interval_count: 1 },
        tenure_type: "REGULAR",
        sequence: 1,
        total_cycles: 0,
        pricing_scheme: {
          fixed_price: { currency_code: "USD", value: (tiers[tier].priceCents / 100).toFixed(2) },
        },
      },
    ],
    payment_preferences: { auto_bill_outstanding: false, payment_failure_threshold: 1 },
  }))
}

async function resolveProduct(call) {
  const path = "/v1/catalogs/products"
  let match
  let inspected = 0
  for (let page = 1; ; page++) {
    const result = await call(path + "?page_size=20&page=" + page + "&total_required=true")
    const products = result.products ?? (result.total_items === 0 ? [] : null)
    if (!Array.isArray(products)) throw Error("Could not inspect PayPal products")
    inspected += products.length
    for (const item of products) {
      if (typeof item?.name !== "string") throw Error("Could not inspect PayPal products")
      if (item.name !== product.name) continue
      if (match) throw Error("Multiple matching PayPal products")
      match = item
    }
    const more = result.total_pages > page || result.links?.some((link) => link.rel === "next")
    if (!more) {
      if (result.total_items !== undefined && inspected !== result.total_items)
        throw Error("Incomplete PayPal product list")
      break
    }
    if (page >= 50) throw Error("Review existing products in PayPal before continuing")
  }
  const item = match ?? (await call(path, product, "freeapilist-product-v2"))
  const id = item?.id
  if (typeof id !== "string" || !/^PROD-[A-Z0-9]{17}$/.test(id))
    throw Error("Unexpected PayPal product identifier")
  const saved = await call(path + "/" + id)
  if (saved?.id !== id || saved.name !== product.name || saved.type !== product.type)
    throw Error("Unexpected PayPal product")
  return id
}

const events = [
  "BILLING.SUBSCRIPTION.CREATED",
  "BILLING.SUBSCRIPTION.ACTIVATED",
  "BILLING.SUBSCRIPTION.UPDATED",
  "BILLING.SUBSCRIPTION.CANCELLED",
  "BILLING.SUBSCRIPTION.SUSPENDED",
  "BILLING.SUBSCRIPTION.EXPIRED",
  "BILLING.SUBSCRIPTION.PAYMENT.FAILED",
  "PAYMENT.SALE.COMPLETED",
  "PAYMENT.SALE.REFUNDED",
  "PAYMENT.SALE.REVERSED",
]

async function listener(env, live, request) {
  const origin = env.SPONSOR_WORKER_URL
  const site = env.SITE_ORIGIN || project.site
  const worker = live ? "freeapilist-sponsors" : "freeapilist-sponsors-sandbox"
  if (
    !origin ||
    !origin.startsWith("https://" + worker + ".") ||
    !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin) ||
    !env.SNAPSHOT_TOKEN ||
    (site === project.site) !== live
  )
    throw Error("Expected a matching Worker and site for this PayPal environment")
  const state = await readSnapshot(origin, env.SNAPSHOT_TOKEN, request, site)
  if (state.checkoutEnabled) throw Error("Pause checkout before provisioning a webhook")
  return origin + "/webhook"
}

async function registerWebhook(call, url) {
  const path = "/v1/notifications/webhooks"
  const { webhooks } = await call(path)
  if (!Array.isArray(webhooks)) throw Error("Could not inspect PayPal webhooks")
  // This project uses a dedicated app. Never forward payment events to a second listener.
  if (webhooks.length > 1 || (webhooks.length && webhooks[0].url !== url))
    throw Error("Check the existing webhook on the PayPal app")
  const { id } =
    webhooks[0] ?? (await call(path, { url, event_types: events.map((name) => ({ name })) }))
  if (!/^[A-Z0-9]+$/.test(id)) throw Error("Unexpected webhook identifier")
  const saved = await call(path + "/" + id)
  const names = saved.event_types?.map((event) => event.name)
  if (
    saved.id !== id ||
    saved.url !== url ||
    names?.length !== events.length ||
    !events.every((event) => names.includes(event))
  )
    throw Error("Verify the webhook URL and subscription events")
  return id
}

export async function provision(args, env, request = fetch) {
  if (!args.length) return planDefinitions()
  const live = args.includes("--live")
  if (
    !args.includes("--apply") ||
    args.some((a) => !["--apply", "--live", "--webhook"].includes(a)) ||
    env.PAYPAL_ENV !== (live ? "live" : "sandbox")
  )
    throw Error("Explicit PayPal environment and matching --apply flags required")
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw Error("Missing PayPal credentials")
  const url = args.includes("--webhook") ? await listener(env, live, request) : null
  const base = live ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com"
  const auth = await request(base + "/v1/oauth2/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization:
        "Basic " +
        Buffer.from(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  })
  if (!auth.ok) throw Error("PayPal authentication failed")
  const { access_token } = await auth.json()
  if (!access_token) throw Error("Missing PayPal access token")
  const billing = "/v1/billing/plans"
  async function call(path, body, requestId) {
    const result = await request(base + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + access_token,
        "Content-Type": "application/json",
        Prefer: "return=representation",
        ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!result.ok) throw Error("PayPal provisioning failed (HTTP " + result.status + ")")
    return result.json()
  }
  const ids = {}
  if (url) ids.PAYPAL_WEBHOOK_ID = await registerWebhook(call, url)
  const productId = await resolveProduct(call)
  const plans = planDefinitions(productId)
  const existing = []
  for (let page = 1; ; page++) {
    const response = await call(billing + "?product_id=" + productId + "&page_size=20&page=" + page)
    existing.push(...(response.plans ?? []))
    if (!response.links?.some((link) => link.rel === "next")) break
    if (page >= 50) throw Error("Review existing plans in PayPal before continuing")
  }
  for (const [i, plan] of plans.entries()) {
    const tier = tierIds[i]
    const matches = existing.filter((p) => p.name === plan.name)
    if (matches.length > 1) throw Error("Multiple matching PayPal plans for " + tier)
    const { id } = matches[0] ?? (await call(billing, plan, "freeapilist-" + tier + "-monthly-v1"))
    if (!/^P-[A-Z0-9]+$/.test(id)) throw Error("Unexpected PayPal plan identifier")
    const saved = await call(billing + "/" + id)
    if (saved.product_id !== productId || saved.name !== plan.name) throw Error("Wrong PayPal plan")
    assertPlan(saved, id, tier)
    ids["PAYPAL_PLAN_" + tier.toUpperCase()] = id
  }
  return ids
}
if (import.meta.main) {
  try {
    const args = process.argv.slice(2)
    const result = await provision(args, process.env)
    if (!args.length) console.log("Offline preview. No PayPal changes made.")
    console.log(JSON.stringify(result, null, 2))
  } catch {
    console.error(
      "Could not verify billing. Check the environment, flags, Worker, credentials and existing PayPal app before retrying.",
    )
    process.exitCode = 1
  }
}
