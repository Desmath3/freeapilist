import { tiers } from "../../src/lib/sponsor-config.ts"
import {
  Failure,
  available,
  cancelAndRefund,
  change,
  closed,
  currentSale,
  date,
  day,
  enqueue,
  read,
  receipt,
  renewing,
  type Booking,
  type Environment,
  type Job,
  type Ledger,
  type Selection,
} from "./ledger.ts"
import { exact, type PayPal, type Subscription, type Transaction, type Webhook } from "./paypal.ts"

export async function loadCatalog(env: Environment) {
  const res = await fetch(env.SITE_ORIGIN + "/api/v1/apis.json", {
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw Error("Catalog unavailable")
  const list = (await res.json()) as { slug: string; category: string; docs: string }[]
  return (item: Selection) => {
    const api = list.find((api) => api.slug === item.slug)
    if (!api || (item.tier === "category" && api.category !== item.category)) return
    const url = new URL(api.docs)
    if (url.protocol === "https:" && !url.username && !url.password) return api.docs
  }
}

// Once recorded, a sale's paid period is immutable. A failed collection may move the next
// billing date without paying for an extra month. Cancellation can remove the next date entirely.
function endDate(time: number, sub: Subscription) {
  const next = Date.parse(sub.billing_info?.next_billing_time ?? "")
  if (next > time && date(next) > date(time) && next - time <= 32 * day) return date(next - day)
  const d = new Date(time)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate()
  d.setUTCMonth(d.getUTCMonth() + 1, Math.min(lastDay, d.getUTCDate()))
  return date(d.getTime() - day)
}

function recordSale(data: Ledger, b: Booking, sub: Subscription, tx: Transaction) {
  if (!["COMPLETED", "REFUNDED", "PARTIALLY_REFUNDED", "REVERSED"].includes(tx.status)) return
  const time = Date.parse(tx.time)
  if (
    !tx.id ||
    !Number.isFinite(time) ||
    time > Date.now() + 60000 ||
    !exact(tx.amount_with_breakdown?.gross_amount, tiers[b.tier].priceCents)
  )
    throw Error("Unexpected PayPal transaction")
  if (data.bookings.some((other) => other.key !== b.key && other.sales.some((s) => s.id === tx.id)))
    throw Error("Payment linked to another subscription")
  let sale = b.sales.find((s) => s.id === tx.id)
  if (!sale) {
    sale = { id: tx.id, time, until: endDate(time, sub), state: "paid" }
    b.sales.push(sale)
  }
  if (tx.status === "REFUNDED" || tx.status === "REVERSED") sale.state = "refunded"
  if (tx.status === "PARTIALLY_REFUNDED" && sale.state !== "refunded") sale.state = "partial"
}

const withdrawal = (event?: Webhook) =>
  event?.event_type === "PAYMENT.SALE.REFUNDED" || event?.event_type === "PAYMENT.SALE.REVERSED"
const saleId = (event: Webhook) => event.resource.sale_id ?? event.resource.id

function accountForWithdrawal(b: Booking, event: Webhook) {
  const sale = b.sales.find((s) => s.id === saleId(event))
  if (!sale) throw new Failure(422, "Payment needs review")
  if (sale.state === "refunded") return
  const amount = event.resource.amount
  if (
    event.event_type === "PAYMENT.SALE.REVERSED" ||
    (amount?.total &&
      amount.currency &&
      exact({ value: amount.total, currency_code: amount.currency }, tiers[b.tier].priceCents))
  )
    sale.state = "refunded"
  else sale.state = "partial"
}

function publicState(b: Booking) {
  const { status, until } = receipt(b)
  return until ? JSON.stringify([status, until, renewing(b)]) : ""
}

const staleCheckout = (b: Booking, now: number) => !b.sales.length && b.created <= now - 30 * day

async function prepare(
  api: PayPal,
  booking: Booking,
  catalog: () => ReturnType<typeof loadCatalog>,
  event?: Webhook,
) {
  const checked = Date.now()
  const { sub, txs } = await api.inspect(booking)
  // A sale webhook can arrive before the transaction feed or subscription status catches up.
  // Let PayPal redeliver it, keeping its event ID eligible until a definitive outcome is known.
  if (
    event?.event_type === "PAYMENT.SALE.COMPLETED" &&
    !booking.sales.some((s) => s.id === event.resource.id) &&
    !txs.some(
      (tx) =>
        tx.id === event.resource.id &&
        ["COMPLETED", "REFUNDED", "PARTIALLY_REFUNDED", "REVERSED"].includes(tx.status),
    )
  )
    throw new Failure(503, "Payment still confirming")
  // Re-check eligibility after the buyer returns from PayPal and on each new collection.
  const newPayment = txs.some(
    (tx) => tx.status === "COMPLETED" && !booking.sales.some((s) => s.id === tx.id),
  )
  const eligible = !newPayment || (await catalog())(booking) === booking.docs
  return (data: Ledger, cleanupAt?: number) => {
    if (event && data.events.includes(event.id)) return false
    const index = data.bookings.findIndex((b) => b.key === booking.key)
    if (index < 0) throw Error("Missing booking")
    // Keep a malformed provider record isolated from other subscriptions in a scheduled batch.
    const b = structuredClone(data.bookings[index])
    // Only a fresh inspection in the scheduled batch can retire an unpaid checkout.
    // An empty transaction feed alone says nothing about future subscription charges.
    const pending = sub.status === "APPROVAL_PENDING"
    if (pending && b.providerStatus !== sub.status && staleCheckout(b, checked))
      throw Error("Inconsistent subscription status")
    const stale = cleanupAt !== undefined && staleCheckout(b, cleanupAt)
    if (
      stale &&
      (pending || sub.status === "CANCELLED" || sub.status === "EXPIRED") &&
      b.checked === booking.checked &&
      b.providerStatus === booking.providerStatus &&
      txs.every((tx) => tx.status === "DECLINED" || tx.status === "FAILED") &&
      !data.jobs.some((job) => job.key === b.key)
    ) {
      data.bookings.splice(index, 1)
      return false
    }
    const before = publicState(b)
    if (checked >= b.checked) {
      b.checked = checked
      if (!closed(b)) b.providerStatus = sub.status
    }
    if (["ACTIVE", "SUSPENDED", "CANCELLED", "EXPIRED"].includes(sub.status)) {
      for (const tx of txs) recordSale(data, b, sub, tx)
    }
    b.sales.sort((a, b) => b.time - a.time)
    if (event && withdrawal(event)) accountForWithdrawal(b, event)
    const paid = currentSale(b)
    if (b.approved === false || b.conflict) {
      cancelAndRefund(
        data,
        b,
        b.approved === false ? b.sales : b.sales.filter((s) => s.until >= date()),
      )
    } else if (paid) {
      if (!eligible || !available(data, b, b.key)) {
        b.conflict = true
        cancelAndRefund(
          data,
          b,
          b.sales.filter((s) => s.until >= date()),
        )
      } else if (!b.starts) {
        b.starts = date(paid.time)
        enqueue(data, b, "review")
      }
    }
    if (before !== publicState(b)) enqueue(data, b, "rebuild")
    if (event) {
      data.events.push(event.id)
      data.events = data.events.slice(-1024)
    }
    data.bookings[index] = b
    return (stale && !b.sales.length) || b.sales.some((s) => s.state === "partial")
  }
}

export async function sync(env: Environment, api: PayPal, booking: Booking, event?: Webhook) {
  const apply = await prepare(api, booking, () => loadCatalog(env), event)
  const needsReview = await change(env, apply)
  if (needsReview)
    console.error("A partial or uncertain sponsorship refund requires private review.")
}

export async function webhook(env: Environment, api: PayPal, headers: Headers, event: Webhook) {
  if (!event?.id || !event.event_type || !event.resource) throw new Failure(400, "Malformed event")
  await api.verify(headers, event)
  const { data } = await read(env)
  if (data.events.includes(event.id)) return
  const subscription = event.event_type.startsWith("BILLING.SUBSCRIPTION.")
    ? event.resource.id
    : event.resource.billing_agreement_id
  const b = data.bookings.find(
    (b) =>
      b.subscription === subscription ||
      (withdrawal(event) && b.sales.some((s) => s.id === saleId(event))),
  )
  if (!b) {
    if (withdrawal(event)) throw new Failure(422, "Unmatched payment needs review")
    return
  }
  await sync(env, api, b, event)
}

async function dispatch(env: Environment, job: Job) {
  if (!env.GITHUB_TOKEN || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY))
    throw Error("Missing repository")
  const response = await fetch(
    "https://api.github.com/repos/" + env.GITHUB_REPOSITORY + "/dispatches",
    {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Bearer " + env.GITHUB_TOKEN,
        Accept: "application/vnd.github+json",
        "User-Agent": "FreeAPIList-Sponsorships",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        event_type: "sponsor_update",
        client_payload: { action: job.action, key: job.key },
      }),
    },
  )
  if (response.status !== 204) throw Error("Dispatch unavailable")
}

async function perform(env: Environment, api: PayPal, job: Job, booking: Booking) {
  if (job.action === "cancel") {
    await api.cancel(booking, job.id)
  } else if (job.action === "refund") {
    const sale = booking.sales.find((s) => s.id === job.sale)!
    if (sale.state !== "refund_pending") return
    const refund = await api.refund(sale, job.id, booking.tier)
    if (!refund.id || !exact(refund.amount, tiers[booking.tier].priceCents))
      throw Error("Unexpected refund")
    if (!["COMPLETED", "PENDING"].includes(refund.status)) throw Error("Refund requires review")
    return refund
  } else {
    if (job.action === "review" && (booking.approved !== undefined || !currentSale(booking))) return
    await dispatch(env, job)
  }
}

// Lease a bounded batch before network calls. After a crash, the job IDs also serve as
// PayPal request IDs. GitHub's handler uses the placement key to deduplicate reviews.
export async function drain(env: Environment, api: PayPal) {
  const batch = await change(env, (data) => {
    const jobs = data.jobs
      .filter((j) => j.retryAt <= Date.now())
      .sort((a, b) => a.retryAt - b.retryAt)
      .slice(0, 6)
    return jobs.map((job) => {
      job.retryAt = Date.now() + 120000
      const booking = data.bookings.find((b) => b.key === job.key)!
      if (job.action === "refund") {
        const sale = booking.sales.find((s) => s.id === job.sale)!
        // Pin the API before the first network call, including ambiguous delivery failures.
        // Only the previous sale-only implementation stored a refund ID without its API.
        const method = sale.refundId ? "v1" : (env.PAYPAL_REFUND_API ?? "v2")
        if (method === "v1" || method === "v2") sale.refundApi ??= method
      }
      return { job, booking }
    })
  })
  if (!batch.length) return
  const results = await Promise.allSettled(
    batch.map(({ job, booking }) => perform(env, api, job, booking)),
  )
  await change(env, (data) => {
    for (const [i, result] of results.entries()) {
      const { job } = batch[i]
      if (result.status === "rejected") {
        console.error("A sponsorship " + job.action + " failed and will retry.")
        continue
      }
      const b = data.bookings.find((b) => b.key === job.key)!
      if (job.action === "cancel") b.providerStatus = "CANCELLED"
      if (job.action === "refund" && result.value) {
        const sale = b.sales.find((s) => s.id === job.sale)!
        if (sale.state === "refund_pending") {
          sale.refundId = result.value.id
          if (result.value.status === "PENDING") continue
          sale.state = "refunded"
        }
      }
      data.jobs = data.jobs.filter((j) => j.id !== job.id)
    }
  })
}

export async function reconcile(env: Environment, api: PayPal) {
  const now = Date.now()
  const { data } = await read(env)
  // Keep enough room for the current 16 paid placements plus unpaid orders. Rotate both
  // queues independently so abandoned checkouts cannot crowd out renewals or late payments.
  const due = data.bookings
    .filter(
      (b) =>
        !closed(b) ||
        staleCheckout(b, now) ||
        currentSale(b) ||
        b.sales.some((s) => s.state === "refund_pending"),
    )
    .sort((a, b) => a.checked - b.checked)
  const paid = due.filter((b) => b.sales.length).slice(0, 16)
  const bookings = [...paid, ...due.filter((b) => !b.sales.length).slice(0, 18 - paid.length)]
  let cached: ReturnType<typeof loadCatalog> | undefined
  const catalog = () => (cached ??= loadCatalog(env))
  const results = await Promise.allSettled(bookings.map((b) => prepare(api, b, catalog)))
  const failed = await change(env, (ledger) => {
    let errors = false
    for (const [i, result] of results.entries()) {
      try {
        if (result.status === "rejected") throw result.reason
        if (result.value(ledger, now)) errors = true
      } catch {
        errors = true
        const b = ledger.bookings.find((b) => b.key === bookings[i].key)
        if (b) b.checked = Math.max(b.checked, now)
      }
    }
    return errors
  })
  await drain(env, api)
  if (failed) throw new Failure(503, "Some payments need review")
}
