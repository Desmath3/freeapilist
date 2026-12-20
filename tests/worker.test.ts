import assert from "node:assert/strict"
import test from "node:test"
import { publicPlacement, readSnapshot } from "../src/lib/sponsor-inventory.ts"
import worker from "../workers/sponsor-webhook/index.ts"
import type { Environment, Bucket } from "../workers/sponsor-webhook/ledger.ts"

class MemoryBucket implements Bucket {
  version = 0
  body = ""
  async get() {
    const body = this.body
    return body ? { httpEtag: '"' + this.version + '"', json: async () => JSON.parse(body) } : null
  }
  async put(_key: string, body: string, options: { onlyIf: Headers }) {
    const match = options.onlyIf.get("if-match")
    if (
      this.body ? match !== '"' + this.version + '"' : options.onlyIf.get("if-none-match") !== "*"
    )
      return null
    this.version++
    this.body = body
    return {}
  }
}

const origin = "https://site.test"
const liveOrigin = "https://freeapilist.dev"
const admin = "a".repeat(40)
const snapshot = "s".repeat(40)
const inputs = {
  tier: "category",
  slug: "forecast",
  category: "weather",
  tagline: "A free weather API",
}
function setup(t: import("node:test").TestContext) {
  const errors = t.mock.method(console, "error", () => {})
  const env: Environment = {
    SITE_ORIGIN: origin,
    PAYPAL_ENV: "sandbox",
    PAYPAL_CLIENT_ID: "mock",
    PAYPAL_CLIENT_SECRET: "secret",
    PAYPAL_MERCHANT_ID: "merchant",
    PAYPAL_WEBHOOK_ID: "webhook",
    PAYPAL_PLAN_CATEGORY: "P-ONE",
    PAYPAL_PLAN_FEATURED: "P-FIVE",
    PAYPAL_PLAN_SIDEBAR: "P-TEN",
    ADMIN_TOKEN: admin,
    SNAPSHOT_TOKEN: snapshot,
    CHECKOUT_ENABLED: "true",
    GITHUB_TOKEN: "mock",
    GITHUB_REPOSITORY: "test/project",
    LEDGER: new MemoryBucket(),
  }
  const requests: string[] = []
  const dispatches: { action: string; key: string }[] = []
  const api = {
    trusted: true,
    redirectPath: "",
    redirectModes: [] as (RequestRedirect | undefined)[],
    verificationBody: "",
    failDispatch: false,
    failCancel: false,
    failRefund: false,
    amount: "1.00",
    currency: "USD",
    host: "www.sandbox.paypal.com",
    price: "1.00",
    refundStatus: "COMPLETED",
    capture: {} as Record<string, unknown>,
    captureUnavailable: false,
    docs: "https://weather.test/docs",
  }
  type Tx = {
    id: string
    status: string
    time: string
    amount_with_breakdown: { gross_amount: { currency_code: string; value: string } }
  }
  const subs = new Map<
    string,
    {
      id: string
      plan_id: string
      custom_id: string
      status: string
      tx: Tx[]
      billing_info: { next_billing_time: string }
    }
  >()
  const now = new Date()
  const time = (delta: number) => new Date(now.getTime() + delta * 86400000).toISOString()
  t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    const u = new URL(url)
    const path = u.pathname
    const body =
      typeof init?.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : {}
    requests.push(path)
    const redirect = path === api.redirectPath
    if (redirect) api.redirectModes.push(init?.redirect)
    // A redirect can carry a valid-looking payload. Reject it based on status alone.
    const reply = (value: unknown) =>
      Response.json(
        value,
        redirect
          ? { status: 307, headers: { Location: "https://other.test/redirected" } }
          : undefined,
      )
    if (u.origin === origin && path === "/api/v1/apis.json")
      return reply([
        { slug: "forecast", category: "weather", docs: api.docs },
        { slug: "meteo", category: "weather", docs: "https://alt.test/" },
      ])
    if (u.hostname === "api.github.com") {
      assert.equal(body.event_type, "sponsor_update")
      assert.deepEqual(Object.keys(body.client_payload).sort(), ["action", "key"])
      if (redirect) return reply({})
      if (api.failDispatch) return new Response(null, { status: 503 })
      dispatches.push(body.client_payload)
      return new Response(null, { status: 204 })
    }
    assert.equal(u.origin, "https://api-m.sandbox.paypal.com")
    if (path === "/v1/oauth2/token") return reply({ access_token: "verified" })
    if (path === "/v1/notifications/verify-webhook-signature") {
      assert.equal(body.webhook_id, "webhook")
      api.verificationBody = String(init?.body)
      return Response.json({ verification_status: api.trusted ? "SUCCESS" : "FAILURE" })
    }
    if (path.startsWith("/v1/billing/plans/")) {
      return reply({
        id: path.split("/").at(-1),
        status: "ACTIVE",
        payment_preferences: { auto_bill_outstanding: false, payment_failure_threshold: 1 },
        billing_cycles: [
          {
            frequency: { interval_unit: "MONTH", interval_count: 1 },
            total_cycles: 0,
            tenure_type: "REGULAR",
            pricing_scheme: { fixed_price: { currency_code: "USD", value: api.price } },
          },
        ],
      })
    }
    if (path === "/v1/billing/subscriptions") {
      const id = "I-ABC" + subs.size
      assert.equal(body.application_context.return_url, origin + "/sponsor/return/?result=success")
      assert.equal(body.application_context.cancel_url, origin + "/sponsor/return/?result=cancel")
      subs.set(id, {
        id,
        plan_id: body.plan_id,
        custom_id: body.custom_id,
        status: "ACTIVE",
        tx: [],
        billing_info: { next_billing_time: time(29) },
      })
      return Response.json({
        id,
        links: [
          {
            rel: "approve",
            href: "https://" + api.host + "/webapps/billing/subscriptions?ba_token=" + id,
          },
        ],
      })
    }
    if (path.startsWith("/v2/payments/")) {
      const sale = path.split("/")[4].replace(/^refund-/, "")
      const amount = { currency_code: "USD", value: api.amount }
      if (path.startsWith("/v2/payments/captures/") && !path.endsWith("/refund")) {
        assert.equal(init?.method, "GET")
        if (api.captureUnavailable) return new Response(null, { status: 404 })
        return Response.json({
          id: sale,
          status: "COMPLETED",
          amount,
          payee: { merchant_id: "merchant" },
          ...api.capture,
        })
      }
      if (path.endsWith("/refund")) {
        assert.equal(init?.method, "POST")
        assert.equal(new Headers(init.headers).get("Prefer"), "return=representation")
        assert.deepEqual(body, {})
        if (api.failRefund) return new Response(null, { status: 503 })
      } else assert.equal(init?.method, "GET")
      return Response.json({
        id: "refund-" + sale,
        amount,
        status: api.refundStatus,
        links: [{ rel: "up", href: u.origin + "/v2/payments/captures/" + sale }],
      })
    }
    if (path.startsWith("/v1/payments/sale/") || path.startsWith("/v1/payments/refund/")) {
      if (api.failRefund) return new Response(null, { status: 503 })
      const sale = path.split("/")[4].replace(/^refund-/, "")
      return Response.json({
        state: api.refundStatus.toLowerCase(),
        id: "refund-" + sale,
        sale_id: sale,
        amount: { total: api.amount, currency: "USD" },
      })
    }
    const sub = subs.get(path.split("/")[4])!
    if (path.endsWith("/transactions")) return Response.json({ transactions: sub.tx })
    if (path.endsWith("/cancel")) {
      if (api.failCancel) return new Response(null, { status: 503 })
      sub.status = "CANCELLED"
      return new Response(null, { status: 204 })
    }
    if (sub) return Response.json(sub)
    throw new Error("Unexpected endpoint " + path)
  })
  const call = async (
    path: string,
    data?: unknown,
    token?: string,
    headers: Record<string, string> = {},
  ) => {
    const req = new Request("https://payments.test" + path, {
      method: data ? "POST" : "GET",
      body: data instanceof Blob ? data : data ? JSON.stringify(data) : null,
      headers: {
        Origin: env.SITE_ORIGIN,
        "content-type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
        "paypal-transmission-id": "tx",
        "paypal-transmission-time": time(0),
        "paypal-auth-algo": "SHA256withRSA",
        "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
        "paypal-transmission-sig": "sig",
        ...headers,
      },
    })
    const tasks: Promise<unknown>[] = []
    const res = await worker.fetch(req, env, {
      waitUntil(p: Promise<unknown>) {
        tasks.push(p)
      },
    })
    await Promise.all(tasks)
    return res
  }
  const checkout = async (data: object = inputs) => {
    const response = await call("/checkout", data)
    assert.equal(response.status, 200)
    const result = (await response.json()) as { reference: string; approvalUrl: string }
    const id = new URL(result.approvalUrl).searchParams.get("ba_token")!
    const sub = subs.get(id)!
    return { ...result, id, sub }
  }
  const pay = (id: string, sale = "SALE" + id, days = -1) =>
    subs.get(id)!.tx.unshift({
      id: sale,
      status: "COMPLETED",
      time: time(days),
      amount_with_breakdown: { gross_amount: { currency_code: api.currency, value: api.amount } },
    })
  const event = (
    id: string,
    idempotency = crypto.randomUUID() as string,
    type = "PAYMENT.SALE.COMPLETED",
    fields: object = {},
  ) =>
    call("/webhook", {
      id: idempotency,
      event_type: type,
      resource: {
        id: type.startsWith("BILLING") ? id : "SALE" + id,
        billing_agreement_id: id,
        ...fields,
      },
    })
  const status = async (reference: string) =>
    (await (await call("/status", { reference })).json()) as { status: string; until?: string }
  const view = () =>
    readSnapshot(
      "https://payments.test",
      snapshot,
      () => call("/snapshot", undefined, snapshot),
      env.SITE_ORIGIN,
    )
  return { env, api, checkout, call, event, status, view, requests, dispatches, pay, time, errors }
}

test("checkout requires an eligible catalog entry and exact monthly plan, and trusts only PayPal approval links", async (t) => {
  const { call, api, env, requests, checkout } = setup(t)
  for (const bad of [
    { ...inputs, tier: "foo" },
    { ...inputs, category: "books" },
    { ...inputs, slug: "unknown" },
    { ...inputs, tagline: "a".repeat(111) },
    { ...inputs, price: 0 },
  ]) {
    assert.equal((await call("/checkout", bad)).status, 400)
  }
  assert.equal(requests.includes("/v1/billing/subscriptions"), false)
  for (const [tier, price] of [
    ["featured", "5.00"],
    ["sidebar", "10.00"],
  ]) {
    api.price = price
    const { sub } = await checkout({ tier, slug: "forecast" })
    assert.equal(sub.plan_id, tier === "featured" ? "P-FIVE" : "P-TEN")
  }
  api.price = "9.99"
  assert.equal((await call("/checkout", inputs)).status, 503)
  api.price = "1.00"
  api.host = "www.paypal.com.bad.test"
  assert.equal((await call("/checkout", inputs)).status, 503)
  env.CHECKOUT_ENABLED = "false"
  assert.equal((await call("/checkout", inputs)).status, 503)
  assert.equal((await call("/snapshot")).status, 401)
  assert.equal((await call("/reconcile", {}, snapshot)).status, 401)
})

test("checkout refuses redirects from the catalog, PayPal OAuth and PayPal API", async (t) => {
  const { api, call, requests } = setup(t)
  const steps = ["/api/v1/apis.json", "/v1/oauth2/token", "/v1/billing/plans/P-ONE"]
  for (const [index, path] of steps.entries()) {
    api.redirectPath = path
    assert.equal((await call("/checkout", inputs)).status, 503)
    assert.deepEqual(requests.splice(0), steps.slice(0, index + 1))
    assert.deepEqual(api.redirectModes.splice(0), ["manual"])
  }
})

test("redirected GitHub dispatches retry at the original destination only", async (t) => {
  const { api, checkout, pay, event, requests, dispatches, env } = setup(t)
  const { id } = await checkout()
  pay(id)
  const path = "/repos/test/project/dispatches"
  api.redirectPath = path
  assert.equal((await event(id)).status, 200)
  assert.deepEqual(api.redirectModes, ["manual", "manual"])
  assert.equal(dispatches.length, 0)
  api.redirectPath = ""
  const later = Date.now() + 180000
  t.mock.method(Date, "now", () => later)
  await worker.scheduled({}, env)
  assert.deepEqual(dispatches.map((job) => job.action).sort(), ["rebuild", "review"])
  assert.equal(requests.filter((p) => p === path).length, 4)
  assert.equal(requests.includes("/redirected"), false)
})

test("checkout requires matching website and PayPal environments before any network call", async (t) => {
  const { env, call, requests } = setup(t)
  for (const [paypalEnvironment, siteOrigin, checkoutEnabled] of [
    ["sandbox", origin, true],
    ["sandbox", "http://localhost:4321", true],
    ["live", liveOrigin, true],
    ["sandbox", liveOrigin, false],
    ["live", "https://staging.freeapilist.dev", false],
    ["live", "https://localhost:4321", false],
  ] as const) {
    env.PAYPAL_ENV = paypalEnvironment
    env.SITE_ORIGIN = siteOrigin
    const response = await call("/snapshot", undefined, snapshot)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      bookings: [],
      checkoutEnabled,
      siteOrigin,
      paypalEnvironment,
    })
    if (!checkoutEnabled) {
      assert.equal((await call("/checkout", inputs)).status, 503)
      assert.equal((await call("/status", { reference: "missing" })).status, 404)
      assert.equal((await call("/reconcile", {}, admin)).status, 200)
    }
  }
  env.PAYPAL_ENV = "live"
  env.SITE_ORIGIN = "http://localhost:4321"
  assert.equal((await call("/checkout", inputs)).status, 503)
  assert.deepEqual(requests, [])
})

test("PayPal postback preserves the exact original webhook JSON as an object", async (t) => {
  const { api, call, time } = setup(t)
  const raw =
    ' {\r\n  "id" : "WH-1", "event_type": "BILLING.SUBSCRIPTION.CREATED",\n' +
    '  "resource":{"id":"I-1", "note":"café \\u002F", "amount":1.00}\n}\n'
  const bytes = new TextEncoder().encode(raw)
  const split = bytes.indexOf(0xc3) + 1
  const event = new Blob([bytes.slice(0, split), bytes.slice(split)])
  assert.equal((await call("/webhook", event)).status, 200)
  assert.deepEqual(JSON.parse(api.verificationBody), {
    transmission_id: "tx",
    transmission_time: time(0),
    transmission_sig: "sig",
    auth_algo: "SHA256withRSA",
    cert_url: "https://api.sandbox.paypal.com/cert",
    webhook_id: "webhook",
    webhook_event: JSON.parse(raw),
  })
  assert.ok(api.verificationBody.includes(raw))
})

test("webhooks reject malformed or oversized data before contacting PayPal", async (t) => {
  const { call, requests } = setup(t)
  const raw = '{"id":"WH-2","event_type":"BILLING.SUBSCRIPTION.CREATED","resource":{"id":"I-2"}}'
  const boundary = raw.padEnd(262144)
  for (const data of [
    new Blob([""]),
    new Blob(["null"]),
    new Blob(["[" + raw + "]"]),
    new Blob([raw + ',"webhook_id":"other"']),
    new Blob([raw.slice(0, -1), ',"note":"', new Uint8Array([0xff]), '"}']),
    new Blob([boundary, " "]),
    new Blob([raw.slice(0, -1), ',"note":"', "é".repeat(131072), '"}']),
  ]) {
    assert.equal((await call("/webhook", data)).status, 400)
  }
  const ok = new Blob([raw])
  const invalidHeaders: Record<string, string>[] = [
    { "content-length": "262145" },
    { "content-type": "text/plain" },
  ]
  for (const headers of invalidHeaders) {
    assert.equal((await call("/webhook", ok, undefined, headers)).status, 400)
  }
  assert.equal(
    (await call("/webhook", ok, undefined, { "paypal-transmission-sig": "" })).status,
    401,
  )
  assert.deepEqual(requests, [])
  assert.equal((await call("/webhook", new Blob([boundary]))).status, 200)
})

test("verification and completed transactions gate review, approved bookings renew and cancellations retain paid time", async (t) => {
  const { checkout, api, view, event, status, pay, dispatches, call, time } = setup(t)
  const { id, reference, sub } = await checkout()
  api.trusted = false
  assert.equal((await event(id)).status, 401)
  api.trusted = true
  await event(id, "start", "BILLING.SUBSCRIPTION.ACTIVATED")
  assert.equal((await status(reference)).status, "confirming")
  assert.equal((await view()).bookings.length, 0)
  assert.equal(dispatches.length, 0)
  pay(id)
  await event(id, "paid")
  await event(id, "paid")
  await event(id, "duplicate")
  assert.equal(dispatches.filter((d) => d.action === "review").length, 1)
  const [pending] = (await view()).bookings
  assert.equal(pending.status, "pending")
  assert.notEqual(pending.key, reference)
  const review = await call("/placement/" + pending.key, undefined, admin)
  assert.deepEqual(publicPlacement.parse(await review.json()), {
    ...inputs,
    key: pending.key,
    docs: api.docs,
    starts: pending.starts,
  })
  assert.equal((await status(reference)).status, "pending")
  const publicJson = JSON.stringify(await view())
  for (const forbidden of [id, reference, "SALE", "@", "paypal.com"])
    assert.equal(publicJson.includes(forbidden), false)
  assert.equal((await call("/decision/" + pending.key, { approved: true }, admin)).status, 200)
  assert.equal((await call("/decision/" + pending.key, { approved: true }, admin)).status, 200)
  assert.equal((await call("/decision/" + pending.key, { approved: false }, admin)).status, 409)
  assert.equal((await status(reference)).status, "active")
  sub.billing_info.next_billing_time = time(30)
  pay(id, "NEW", 0)
  await event(id, "renew", "PAYMENT.SALE.COMPLETED", { id: "NEW" })
  assert.equal((await view()).bookings[0].until, time(29).slice(0, 10))
  sub.status = "CANCELLED"
  await event(id, "canceled", "BILLING.SUBSCRIPTION.CANCELLED")
  assert.equal((await view()).bookings[0].renewing, false)
  assert.equal((await view()).bookings[0].until, time(29).slice(0, 10))
})

test("competing buyers claim one category atomically, losing subscription receives just one cancellation and refund", async (t) => {
  const { checkout, pay, view, event, status, requests, call } = setup(t)
  const a = await checkout(),
    b = await checkout({ ...inputs, slug: "meteo" })
  pay(a.id)
  pay(b.id)
  await Promise.all([event(a.id), event(b.id)])
  assert.equal((await view()).bookings.length, 1)
  await event(a.id)
  await event(b.id)
  assert.deepEqual(
    [(await status(a.reference)).status, (await status(b.reference)).status].sort(),
    ["pending", "refunded"],
  )
  assert.equal(requests.filter((p) => p.endsWith("/refund")).length, 1)
  assert.equal(requests.filter((p) => p.endsWith("/cancel")).length, 1)
  assert.equal((await call("/checkout", inputs)).status, 409)
})

test("rejected bookings release inventory immediately and retry failed cancellation, refund and dispatch", async (t) => {
  const { api, checkout, pay, event, call, view, status, requests, dispatches, env } = setup(t)
  const { id, reference } = await checkout()
  const now = Date.now()
  api.failDispatch = true
  pay(id)
  await event(id)
  const [pending] = (await view()).bookings
  assert.equal(pending.docs, api.docs)
  assert.equal(dispatches.length, 0)
  api.failDispatch = false
  const clock = t.mock.method(Date, "now", () => now + 180000)
  await worker.scheduled({}, env)
  assert.equal(dispatches.filter((j) => j.action === "review").length, 1)
  api.failCancel = true
  api.failRefund = true
  assert.equal((await call("/decision/" + pending.key, { approved: false }, admin)).status, 200)
  assert.equal((await status(reference)).status, "refund_pending")
  assert.equal((await view()).bookings.length, 0)
  assert.equal((await call("/placement/" + pending.key, undefined, admin)).status, 200)
  assert.equal((await call("/placement/" + pending.key, undefined, snapshot)).status, 401)
  api.failCancel = false
  api.failRefund = false
  api.refundStatus = "PENDING"
  env.PAYPAL_REFUND_API = "v1"
  env.CHECKOUT_ENABLED = "false"
  clock.mock.mockImplementation(() => now + 360000)
  assert.equal((await call("/reconcile", {}, admin)).status, 200)
  assert.equal((await status(reference)).status, "refund_pending")
  api.refundStatus = "COMPLETED"
  clock.mock.mockImplementation(() => now + 540000)
  await worker.scheduled({}, env)
  assert.equal((await status(reference)).status, "refunded")
  await event(id)
  assert.equal((await call("/decision/" + pending.key, { approved: false }, admin)).status, 200)
  assert.equal(requests.filter((p) => p.endsWith("/refund")).length, 2)
  assert.equal(requests.filter((p) => p.endsWith("/cancel")).length, 2)
  assert.equal(requests.filter((p) => p.startsWith("/v2/payments/refunds/")).length, 1)
  assert.ok(requests.every((p) => !p.startsWith("/v1/payments/")))
  assert.equal((await view()).checkoutEnabled, false)
})

test("v2 verifies the capture before refunding and never sends an unmatched payment to the legacy API", async (t) => {
  const { api, env, checkout, pay, event, view, call, status, requests } = setup(t)
  const { id, reference } = await checkout()
  pay(id)
  await event(id)
  const [{ key }] = (await view()).bookings
  api.captureUnavailable = true
  await call("/decision/" + key, { approved: false }, admin)
  api.captureUnavailable = false
  const now = Date.now()
  let elapsed = 0
  t.mock.method(Date, "now", () => now + elapsed)
  for (const invalid of [
    { id: "other" },
    { payee: { merchant_id: "other" } },
    { status: "PENDING" },
    { amount: { currency_code: "USD", value: "0.01" } },
    { amount: { currency_code: "EUR", value: "1.00" } },
  ]) {
    api.capture = invalid
    elapsed += 180000
    await worker.scheduled({}, env)
    assert.equal((await status(reference)).status, "refund_pending")
  }
  assert.equal(requests.filter((p) => p.startsWith("/v2/payments/captures/")).length, 6)
  assert.ok(requests.every((p) => !p.endsWith("/refund") && !p.startsWith("/v1/payments/")))
  api.capture = {}
  elapsed += 180000
  await worker.scheduled({}, env)
  assert.equal((await status(reference)).status, "refunded")
  assert.equal(requests.filter((p) => p.endsWith("/refund")).length, 1)
})

test("sale-only merchants can opt into v1 and keep polling that version after a config change", async (t) => {
  const { api, env, checkout, pay, event, view, call, status, requests } = setup(t)
  env.PAYPAL_REFUND_API = "v1"
  const { id, reference } = await checkout()
  pay(id)
  await event(id)
  const [{ key }] = (await view()).bookings
  api.refundStatus = "PENDING"
  await call("/decision/" + key, { approved: false }, admin)
  assert.equal((await status(reference)).status, "refund_pending")
  env.PAYPAL_REFUND_API = "v2"
  api.refundStatus = "COMPLETED"
  const now = Date.now()
  t.mock.method(Date, "now", () => now + 180000)
  await worker.scheduled({}, env)
  assert.equal((await status(reference)).status, "refunded")
  assert.deepEqual(
    requests.filter((p) => p.includes("/payments/")),
    ["/v1/payments/sale/SALE" + id + "/refund", "/v1/payments/refund/refund-SALE" + id],
  )
})

test("incorrect merchant, plan, binding, amount and currency never create a paid hold", async (t) => {
  const { api, checkout, pay, event, view } = setup(t)
  const { id, sub } = await checkout()
  const plan = sub.plan_id,
    custom = sub.custom_id
  assert.equal(
    (
      await event(id, "wrong-account", "PAYMENT.SALE.COMPLETED", {
        payee: { merchant_id: "other" },
      })
    ).status,
    503,
  )
  sub.plan_id = "P-OTHER"
  assert.equal((await event(id)).status, 503)
  sub.plan_id = plan
  sub.custom_id = "another-order"
  assert.equal((await event(id)).status, 503)
  sub.custom_id = custom
  api.currency = "EUR"
  pay(id)
  assert.equal((await event(id)).status, 503)
  sub.tx[0].amount_with_breakdown.gross_amount = { currency_code: "USD", value: "0.99" }
  assert.equal((await event(id)).status, 503)
  assert.deepEqual((await view()).bookings, [])
})

test("a signed reversal removes the covered period and a late completed event cannot restore it", async (t) => {
  const { checkout, pay, event, view, status, call } = setup(t)
  const { id, reference } = await checkout()
  pay(id)
  await event(id)
  const [{ key }] = (await view()).bookings
  await call("/decision/" + key, { approved: true }, admin)
  await event(id, "reversal", "PAYMENT.SALE.REVERSED")
  await event(id, "late-sale")
  assert.equal((await status(reference)).status, "refunded")
  assert.deepEqual((await view()).bookings, [])
  assert.equal(
    (await event(id, "unknown", "PAYMENT.SALE.REFUNDED", { sale_id: "unknown" })).status,
    422,
  )
})

test("partial refunds withdraw the affected paid period and flag the sale for private review", async (t) => {
  const { checkout, pay, event, view, status, errors } = setup(t)
  const { id, reference } = await checkout()
  pay(id)
  await event(id)
  await event(id, "partial", "PAYMENT.SALE.REFUNDED", {
    sale_id: "SALE" + id,
    amount: { total: "0.50", currency: "USD" },
  })
  assert.deepEqual((await view()).bookings, [])
  assert.equal((await status(reference)).status, "refund_pending")
  assert.ok(errors.mock.calls.some((call) => String(call.arguments[0]).includes("private review")))
  await event(id, "full", "PAYMENT.SALE.REFUNDED", {
    sale_id: "SALE" + id,
    amount: { total: "1.00", currency: "USD" },
  })
  assert.equal((await status(reference)).status, "refunded")
})

test("a failed renewal cannot extend paid coverage, and a late payment competes for capacity again", async (t) => {
  const { checkout, pay, event, view, status, time, call } = setup(t)
  const first = await checkout()
  pay(first.id)
  await event(first.id)
  const [initial] = (await view()).bookings
  await call("/decision/" + initial.key, { approved: true }, admin)
  first.sub.status = "SUSPENDED"
  first.sub.billing_info.next_billing_time = time(60)
  await event(first.id, "suspended", "BILLING.SUBSCRIPTION.PAYMENT.FAILED")
  assert.equal((await view()).bookings[0].until, initial.until)
  t.mock.method(Date, "now", () => Date.parse(time(30)))
  assert.deepEqual((await view()).bookings, [])
  assert.equal((await status(first.reference)).status, "expired")
  const second = await checkout({ ...inputs, slug: "meteo" })
  second.sub.billing_info.next_billing_time = time(60)
  pay(second.id, "SECOND", 30)
  await event(second.id, "second", "PAYMENT.SALE.COMPLETED", { id: "SECOND" })
  first.sub.status = "ACTIVE"
  pay(first.id, "LATE", 30)
  await event(first.id, "returned", "PAYMENT.SALE.COMPLETED", { id: "LATE" })
  assert.equal((await view()).bookings.length, 1)
  assert.equal((await status(first.reference)).status, "refunded")
  assert.equal((await status(second.reference)).status, "pending")
})

test("changed destinations require a new booking and cannot earn a spot on stale checkout data", async (t) => {
  const { api, checkout, pay, event, view, status } = setup(t)
  const { id, reference } = await checkout()
  api.docs = "https://changed.test/docs"
  pay(id)
  await event(id)
  assert.equal((await status(reference)).status, "refunded")
  assert.deepEqual((await view()).bookings, [])
})

test("browser endpoints answer only the configured origin and keep receipt references out of URLs", async (t) => {
  const { call, env, checkout } = setup(t)
  const { reference } = await checkout()
  const ctx = { waitUntil() {} }
  const preflight = (site: string) =>
    worker.fetch(
      new Request("https://payments.test/checkout", {
        method: "OPTIONS",
        headers: { Origin: site },
      }),
      env,
      ctx,
    )
  assert.equal((await preflight(origin)).headers.get("Access-Control-Allow-Origin"), origin)
  assert.equal((await preflight("https://untrusted.test")).status, 403)
  assert.equal((await call("/status?reference=" + reference)).status, 401)
  assert.equal((await call("/status", { reference: "missing" })).status, 404)
  assert.equal(
    (await call("/snapshot", undefined, snapshot)).headers.get("cache-control"),
    "no-store",
  )
})

test("delayed transaction indexing retries the same delivery and recovers from a stale same-day billing pointer", async (t) => {
  const { checkout, pay, event, view, time, dispatches } = setup(t)
  const { id, sub } = await checkout()
  assert.equal((await event(id, "arrived-early")).status, 503)
  assert.deepEqual((await view()).bookings, [])
  pay(id)
  const saleTime = Date.parse(time(-1))
  sub.billing_info.next_billing_time = new Date(saleTime + 1).toISOString()
  assert.equal((await event(id, "arrived-early")).status, 200)
  const [pending] = (await view()).bookings
  assert.equal(pending.status, "pending")
  assert.ok(pending.until >= time(25).slice(0, 10))
  await event(id, "arrived-early")
  assert.equal(dispatches.filter((job) => job.action === "review").length, 1)
})

test("reconciliation confirms missing webhooks beyond the first six orders and isolates malformed payments", async (t) => {
  const { checkout, pay, view, status, env, api } = setup(t)
  const bad = await checkout()
  api.amount = "1.99"
  pay(bad.id)
  api.amount = "1.00"
  for (let i = 0; i < 7; i++) await checkout()
  const valid = await checkout()
  pay(valid.id)
  await assert.rejects(worker.scheduled({}, env), /need review/)
  assert.equal((await view()).bookings.length, 1)
  assert.equal((await status(valid.reference)).status, "pending")
})

test("sandbox and live use separate ledger keys and cannot authorize each other", async (t) => {
  const { env, checkout, pay, view, event, call } = setup(t)
  const { id } = await checkout()
  pay(id)
  await event(id)
  const bucket = env.LEDGER
  const seen: string[] = []
  const get = bucket.get.bind(bucket)
  t.mock.method(bucket, "get", async (key: string) => {
    seen.push(key)
    return key.startsWith("sandbox/") ? get(key) : null
  })
  assert.equal((await view()).bookings.length, 1)
  env.PAYPAL_ENV = "live"
  env.SITE_ORIGIN = liveOrigin
  assert.deepEqual((await view()).bookings, [])
  assert.deepEqual(seen, ["sandbox/inventory.json", "live/inventory.json"])
  env.ADMIN_TOKEN = env.SNAPSHOT_TOKEN
  assert.equal((await call("/reconcile", {}, snapshot)).status, 503)
})
