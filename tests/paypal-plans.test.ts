import { test } from "node:test"
import assert from "node:assert/strict"
import { provision, planDefinitions } from "../scripts/paypal-plans.mjs"

type Plan = ReturnType<typeof planDefinitions>[number]
const env = { PAYPAL_ENV: "sandbox", PAYPAL_CLIENT_ID: "client", PAYPAL_CLIENT_SECRET: "private" }
test("plan preview is offline and uses the same monthly USD prices as the site", async () => {
  let called = false
  const plans = await provision([], {}, async () => {
    called = true
    throw Error("unexpected network")
  })
  assert.equal(called, false)
  assert.deepEqual(plans, planDefinitions())
  assert.deepEqual(
    plans.map((p: Plan) => p.billing_cycles[0].pricing_scheme.fixed_price.value),
    ["1.00", "5.00", "10.00"],
  )
  for (const p of plans) {
    assert.equal(p.billing_cycles.length, 1)
    assert.equal(p.billing_cycles[0].total_cycles, 0)
    assert.deepEqual(p.billing_cycles[0].frequency, { interval_unit: "MONTH", interval_count: 1 })
    assert.equal(p.payment_preferences.auto_bill_outstanding, false)
    assert.equal(p.payment_preferences.payment_failure_threshold, 1)
  }
})
test("plan writes require an explicit matching environment and valid credentials", async () => {
  const unexpected = async () => {
    throw Error("unexpected network")
  }
  await assert.rejects(
    provision(["--apply"], { ...env, PAYPAL_ENV: "live" }, unexpected),
    /environment/i,
  )
  await assert.rejects(provision(["--apply", "--live"], env, unexpected), /environment/i)
  await assert.rejects(
    provision(["--apply"], { PAYPAL_ENV: "sandbox" }, unexpected),
    /credentials/i,
  )
})
test("provisioning can resume without duplicating a product or plans and rejects billing drift", async () => {
  const plans: (Plan & { id: string })[] = []
  let product: { id: string } | undefined
  const mock: typeof fetch = async (address, options = {}) => {
    assert.equal(options.redirect, "error")
    const url = new URL(String(address))
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com")
    const headers = new Headers(options.headers)
    if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "access" })
    assert.equal(headers.get("Authorization"), "Bearer access")
    if (options.method === "POST") {
      assert(headers.get("PayPal-Request-Id"))
      const obj = JSON.parse(String(options.body))
      if (url.pathname === "/v1/catalogs/products") {
        assert.equal(product, undefined)
        product = obj
        return Response.json(obj)
      }
      assert.equal(url.pathname, "/v1/billing/plans")
      assert.equal(obj.product_id, product?.id)
      const record = { ...obj, id: "P-TEST" + plans.length }
      plans.push(record)
      return Response.json(record)
    }
    if (url.pathname.startsWith("/v1/catalogs/products/"))
      return product ? Response.json(product) : new Response(null, { status: 404 })
    if (url.pathname === "/v1/billing/plans") {
      assert.equal(url.searchParams.get("product_id"), product?.id)
      return Response.json({ plans })
    }
    return Response.json(plans.find((p) => url.pathname === "/v1/billing/plans/" + p.id))
  }
  const ids = await provision(["--apply"], env, mock)
  assert.deepEqual(ids, {
    PAYPAL_PLAN_CATEGORY: "P-TEST0",
    PAYPAL_PLAN_FEATURED: "P-TEST1",
    PAYPAL_PLAN_SIDEBAR: "P-TEST2",
  })
  assert.deepEqual(await provision(["--apply"], env, mock), ids)
  assert.equal(plans.length, 3)
  plans[1].billing_cycles[0].pricing_scheme.fixed_price.value = "9.00"
  await assert.rejects(provision(["--apply"], env, mock), /plan/i)
})
