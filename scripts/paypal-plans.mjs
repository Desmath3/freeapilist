// Offline by default. This utility creates merchant catalog entries only.
// It has no buyer, subscription, or payment operations.
import { tierIds, tiers } from "../src/lib/sponsor-config.ts"
import { assertPlan } from "../workers/sponsor-webhook/paypal.ts"

const product = { id: "PROD-FREEAPILISTPROMO1", name: "FreeAPIList sponsorships", type: "SERVICE" }
export function planDefinitions() {
  return tierIds.map((tier) => ({
    product_id: product.id,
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

export async function provision(args, env, request = fetch) {
  const plans = planDefinitions()
  if (!args.length) return plans
  const live = args.includes("--live")
  if (
    !args.includes("--apply") ||
    args.some((a) => a !== "--apply" && a !== "--live") ||
    env.PAYPAL_ENV !== (live ? "live" : "sandbox")
  )
    throw Error("Explicit PayPal environment and matching --apply flags required")
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw Error("Missing PayPal credentials")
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
  const products = "/v1/catalogs/products"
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
    if (result.status === 404 && path === products + "/" + product.id) return null
    if (!result.ok) throw Error("PayPal catalog operation failed (HTTP " + result.status + ")")
    return result.json()
  }
  const item =
    (await call(products + "/" + product.id)) ??
    (await call(products, product, "freeapilist-product-v1"))
  if (item.id !== product.id || item.name !== product.name || item.type !== product.type)
    throw Error("Unexpected PayPal product")
  const existing = []
  for (let page = 1; ; page++) {
    const response = await call(
      billing + "?product_id=" + product.id + "&page_size=20&page=" + page,
    )
    existing.push(...(response.plans ?? []))
    if (!response.links?.some((link) => link.rel === "next")) break
    if (page >= 50) throw Error("Review existing plans in PayPal before continuing")
  }
  const ids = {}
  for (const [i, plan] of plans.entries()) {
    const tier = tierIds[i]
    const matches = existing.filter((p) => p.name === plan.name)
    if (matches.length > 1) throw Error("Multiple matching PayPal plans for " + tier)
    const { id } = matches[0] ?? (await call(billing, plan, "freeapilist-" + tier + "-monthly-v1"))
    if (!/^P-[A-Z0-9]+$/.test(id)) throw Error("Unexpected PayPal plan identifier")
    const saved = await call(billing + "/" + id)
    if (saved.product_id !== product.id || saved.name !== plan.name)
      throw Error("Wrong PayPal plan")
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
      "Could not verify all plans. Check the environment, flags, credentials and existing PayPal catalog before retrying.",
    )
    process.exitCode = 1
  }
}
