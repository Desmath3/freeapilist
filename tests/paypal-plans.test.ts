import { test } from "node:test"
import assert from "node:assert/strict"
import { provision, planDefinitions } from "../scripts/paypal-plans.mjs"

type Plan = ReturnType<typeof planDefinitions>[number]
const env = { PAYPAL_ENV: "sandbox", PAYPAL_CLIENT_ID: "client", PAYPAL_CLIENT_SECRET: "private" }
const sandbox = {
  ...env,
  SPONSOR_WORKER_URL: "https://freeapilist-sponsors-sandbox.example.workers.dev",
  SITE_ORIGIN: "https://staging.example.com",
  SNAPSHOT_TOKEN: "snapshot",
}
const paused = {
  bookings: [],
  checkoutEnabled: false,
  siteOrigin: sandbox.SITE_ORIGIN,
  paypalEnvironment: "sandbox",
}
const service = {
  name: "FreeAPIList sponsorships",
  type: "SERVICE",
  id: "PROD-6XB24663H4094933M",
}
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
    assert(!Object.hasOwn(p, "product_id"))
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
test("webhook setup requires a paused Worker with the matching origin and environment", async () => {
  const args = ["--apply", "--webhook"]
  const unexpected = async () => {
    throw Error("unexpected network")
  }
  await assert.rejects(provision(["--webhook"], sandbox, unexpected), /environment/i)
  await assert.rejects(provision(args, env, unexpected), /matching worker/i)
  for (const SPONSOR_WORKER_URL of [
    "https://freeapilist-sponsors.example.workers.dev",
    sandbox.SPONSOR_WORKER_URL + ".example.org",
    sandbox.SPONSOR_WORKER_URL + "/extra",
  ])
    await assert.rejects(
      provision(args, { ...sandbox, SPONSOR_WORKER_URL }, unexpected),
      /matching worker/i,
    )
  await assert.rejects(
    provision([...args, "--live"], { ...sandbox, PAYPAL_ENV: "live" }, unexpected),
    /matching worker/i,
  )
  for (const change of [
    { siteOrigin: "https://unrelated.example" },
    { paypalEnvironment: "live" },
    { checkoutEnabled: true },
  ]) {
    await assert.rejects(
      provision(args, sandbox, async (address) => {
        assert.equal(address, sandbox.SPONSOR_WORKER_URL + "/snapshot")
        return Response.json({ ...paused, ...change })
      }),
      /mismatch|pause checkout/i,
    )
  }
})
test("provisioning can resume without duplicating the product, plans or webhook and rejects drift", async () => {
  const plans: (Plan & { id: string })[] = []
  const webhooks: { id: string; url: string; event_types: { name: string }[] }[] = []
  let product: typeof service | undefined
  let reads = 0
  const mock: typeof fetch = async (address, options = {}) => {
    assert.equal(options.redirect, "error")
    const url = new URL(String(address))
    const headers = new Headers(options.headers)
    if (url.origin === sandbox.SPONSOR_WORKER_URL) {
      assert.equal(url.pathname, "/snapshot")
      assert.equal(headers.get("Authorization"), "Bearer snapshot")
      return Response.json(paused)
    }
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com")
    if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "access" })
    assert.equal(headers.get("Authorization"), "Bearer access")
    if (url.pathname === "/v1/notifications/webhooks") {
      if (options.method === "GET") return Response.json({ webhooks })
      assert.equal(options.method, "POST")
      assert.equal(webhooks.length, 0)
      const body = JSON.parse(String(options.body))
      assert.equal(body.url, sandbox.SPONSOR_WORKER_URL + "/webhook")
      assert.equal(body.event_types.length, 10)
      webhooks.push({ ...body, id: "WHID123" })
      return Response.json(webhooks[0])
    }
    if (url.pathname === "/v1/notifications/webhooks/WHID123") {
      assert.equal(options.method, "GET")
      return Response.json(webhooks[0])
    }
    if (options.method === "POST") {
      assert(headers.get("PayPal-Request-Id"))
      const obj = JSON.parse(String(options.body))
      if (url.pathname === "/v1/catalogs/products") {
        assert.equal(product, undefined)
        assert.equal(headers.get("PayPal-Request-Id"), "freeapilist-product-v2")
        assert.deepEqual(obj, { name: service.name, type: service.type })
        product = service
        return Response.json({ id: service.id })
      }
      assert.equal(url.pathname, "/v1/billing/plans")
      assert.equal(obj.product_id, product?.id)
      const record = { ...obj, id: "P-TEST" + plans.length }
      plans.push(record)
      return Response.json(record)
    }
    if (url.pathname === "/v1/catalogs/products") {
      const page = url.searchParams.get("page")
      if (page === "1")
        return Response.json({
          products: [{ name: service.name + " archived", id: "PROD-8XB24663H4094933M" }],
          links: [{ rel: "next" }],
        })
      assert.equal(page, "2")
      return Response.json({ products: product ? [{ id: product.id, name: product.name }] : [] })
    }
    if (url.pathname === "/v1/catalogs/products/" + service.id) {
      assert(product)
      reads++
      return Response.json(product)
    }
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
  assert.equal(reads, 2)
  assert.equal(webhooks.length, 0)
  const args = ["--apply", "--webhook"]
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await provision(args, sandbox, mock), { ...ids, PAYPAL_WEBHOOK_ID: "WHID123" })
  assert.equal(webhooks.length, 1)
  webhooks[0].event_types[0] = { name: "*" }
  await assert.rejects(provision(args, sandbox, mock), /subscription events/i)
  webhooks[0].url = "https://existing.example.com/webhook"
  await assert.rejects(provision(args, sandbox, mock), /existing webhook/i)
  assert.equal(plans.length, 3)
  plans[1].billing_cycles[0].pricing_scheme.fixed_price.value = "9.00"
  await assert.rejects(provision(["--apply"], env, mock), /plan/i)
})

test("ambiguous or unverified products cannot create plans", async () => {
  const other = { ...service, id: "PROD-8XB24663H4094933M" }
  const products = "/v1/catalogs/products"
  for (const scenario of [
    { first: [service], second: [other], error: /multiple/i },
    { first: [], total: 1, error: /incomplete/i },
    { first: [{ ...service, id: "PROD-bad/path" }], error: /identifier/i },
    { first: [service], saved: { ...service, type: "PHYSICAL" }, error: /unexpected.*product/i },
    { first: [service], saved: { ...service, name: "Other" }, error: /unexpected.*product/i },
    { first: [service], saved: other, error: /unexpected.*product/i },
    { first: [], created: { id: "invalid" }, error: /identifier/i },
    {
      first: [],
      created: service,
      saved: { ...service, type: "DIGITAL" },
      error: /unexpected.*product/i,
    },
  ]) {
    const mock: typeof fetch = async (address, options = {}) => {
      const url = new URL(String(address))
      if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "access" })
      if (url.pathname === products && options.method === "GET") {
        if (url.searchParams.get("page") === "2")
          return Response.json({ products: scenario.second })
        return Response.json({
          products: scenario.first,
          total_items: scenario.total,
          links: scenario.second ? [{ rel: "next" }] : [],
        })
      }
      if (url.pathname === products && scenario.created) return Response.json(scenario.created)
      if (url.pathname === products + "/" + service.id && scenario.saved)
        return Response.json(scenario.saved)
      assert.fail("Unexpected catalog or billing request")
    }
    await assert.rejects(provision(["--apply"], env, mock), scenario.error)
  }
})
