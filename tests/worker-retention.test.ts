import assert from "node:assert/strict"
import test from "node:test"
import {
  day,
  snapshot,
  type Booking,
  type Environment,
  type Ledger,
} from "../workers/sponsor-webhook/ledger.ts"
import { paypal, type Transaction } from "../workers/sponsor-webhook/paypal.ts"
import { reconcile, sync } from "../workers/sponsor-webhook/reconcile.ts"

function checkout(key: string, providerStatus = "APPROVAL_PENDING", age = 31): Booking {
  return {
    key,
    providerStatus,
    created: Date.now() - age * day,
    checked: 0,
    subscription: "I-" + key,
    reference: "receipt-" + key,
    tier: "category",
    category: "weather",
    slug: "forecast",
    docs: "https://weather.test/docs",
    sales: [],
  }
}

function setup(bookings: Booking[]) {
  const ledger: Ledger = { bookings, events: [], jobs: [] }
  const env: Environment = {
    SITE_ORIGIN: "https://site.test",
    PAYPAL_ENV: "sandbox",
    CHECKOUT_ENABLED: "false",
    PAYPAL_CLIENT_ID: "",
    PAYPAL_CLIENT_SECRET: "",
    PAYPAL_MERCHANT_ID: "",
    PAYPAL_WEBHOOK_ID: "",
    PAYPAL_PLAN_CATEGORY: "",
    PAYPAL_PLAN_FEATURED: "",
    PAYPAL_PLAN_SIDEBAR: "",
    ADMIN_TOKEN: "",
    SNAPSHOT_TOKEN: "",
    GITHUB_TOKEN: "test",
    GITHUB_REPOSITORY: "test/project",
    LEDGER: {
      async get() {
        return { httpEtag: '"1"', json: async () => structuredClone(ledger) }
      },
      async put(_key: string, body: string) {
        Object.assign(ledger, JSON.parse(body))
        return {}
      },
    },
  }
  const statuses = new Map(bookings.map((b) => [b.key, b.providerStatus]))
  const transactions = new Map<string, Transaction[]>()
  const inspected: string[] = []
  const api = paypal(env)
  api.inspect = async (b) => {
    inspected.push(b.key)
    const status = statuses.get(b.key)
    if (!status) throw Error("Provider unavailable")
    return {
      sub: { status, id: b.subscription, plan_id: "P-ONE", custom_id: "merchant:" + b.key },
      txs: transactions.get(b.key) ?? [],
    }
  }
  return {
    ledger,
    statuses,
    transactions,
    inspected,
    run: () => reconcile(env, api),
    refresh: () => sync(env, api, ledger.bookings[0]),
  }
}

test("stale unconfirmed subscriptions stay in rotation and require private review", async () => {
  const state = setup([
    checkout("active", "ACTIVE"),
    checkout("approved", "APPROVED"),
    checkout("suspended", "SUSPENDED"),
    checkout("changed"),
    checkout("unavailable"),
    checkout("pending", "CANCELLED"),
    checkout("abandoned"),
    checkout("expired", "EXPIRED"),
    checkout("cancelled"),
    checkout("recent", "APPROVAL_PENDING", 29),
  ])
  state.statuses.set("changed", "ACTIVE")
  state.statuses.delete("unavailable")
  state.statuses.set("cancelled", "CANCELLED")
  state.transactions.set("pending", [
    { id: "payment", status: "PENDING", time: new Date().toISOString() },
  ])
  await assert.rejects(state.run(), { status: 503, message: "Some payments need review" })
  assert.equal(state.inspected.length, 10)
  assert.deepEqual(
    state.ledger.bookings.map((b) => b.key),
    ["active", "approved", "suspended", "changed", "unavailable", "pending", "recent"],
  )
  assert.equal(state.ledger.bookings.find((b) => b.key === "changed")?.providerStatus, "ACTIVE")
  assert.deepEqual(snapshot(state.ledger), [])
  assert.deepEqual(state.ledger.jobs, [])
})

test("only freshly verified checkouts in the bounded batch can be removed", async () => {
  const state = setup(Array.from({ length: 20 }, (_, i) => checkout("order-" + i)))
  state.ledger.jobs.push({
    id: "queued",
    key: "order-0",
    action: "cancel",
    retryAt: Date.now() + day,
  })
  await assert.rejects(state.run(), { status: 503 })
  assert.equal(state.inspected.length, 18)
  assert.deepEqual(
    state.ledger.bookings.map((b) => b.key),
    ["order-0", "order-18", "order-19"],
  )
  assert.equal(state.ledger.jobs.length, 1)
  await assert.rejects(state.run(), { status: 503 })
  assert.deepEqual(
    state.ledger.bookings.map((b) => b.key),
    ["order-0"],
  )
  state.ledger.jobs = []
  state.statuses.set("order-0", "CANCELLED")
  await state.run()
  assert.deepEqual(state.ledger.bookings, [])
})

test("an inconsistent PayPal response cannot turn an active booking into an abandoned one", async () => {
  const state = setup([checkout("active", "ACTIVE")])
  state.statuses.set("active", "APPROVAL_PENDING")
  await assert.rejects(state.refresh(), /Inconsistent subscription status/)
  await assert.rejects(state.run(), { status: 503 })
  assert.equal(state.ledger.bookings[0].providerStatus, "ACTIVE")
})

test("a delayed verified sale can recover a stale booking and request review once", async (t) => {
  const state = setup([checkout("late", "ACTIVE")])
  const actions: string[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url === "https://site.test/api/v1/apis.json") return Response.json([checkout("late")])
    assert.equal(url, "https://api.github.com/repos/test/project/dispatches")
    actions.push(JSON.parse(String(init?.body)).client_payload.action)
    return new Response(null, { status: 204 })
  })
  await assert.rejects(state.run(), { status: 503 })
  state.transactions.set("late", [
    {
      id: "payment",
      status: "COMPLETED",
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: "USD", value: "1.00" } },
    },
  ])
  await state.run()
  await state.run()
  assert.deepEqual(actions, ["review", "rebuild"])
  assert.equal(snapshot(state.ledger)[0]?.status, "pending")
  assert.equal(state.ledger.bookings[0].sales.length, 1)
})
