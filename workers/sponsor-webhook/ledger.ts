import { tiers, type Tier } from "../../src/lib/sponsor-config.ts"

type RefundApi = "v2" | "v1"

// The subset of the R2 bindings this Worker needs, also used by the in-memory test bucket.
export interface Bucket {
  get(key: string): Promise<{ httpEtag: string; json(): Promise<unknown> } | null>
  put(key: string, body: string, options: { onlyIf: Headers }): Promise<unknown | null>
}

export interface Environment {
  LEDGER: Bucket
  SITE_ORIGIN: string
  CHECKOUT_ENABLED: string
  PAYPAL_ENV: "sandbox" | "live"
  PAYPAL_REFUND_API?: RefundApi
  PAYPAL_CLIENT_ID: string
  PAYPAL_CLIENT_SECRET: string
  PAYPAL_MERCHANT_ID: string
  PAYPAL_WEBHOOK_ID: string
  PAYPAL_PLAN_CATEGORY: string
  PAYPAL_PLAN_FEATURED: string
  PAYPAL_PLAN_SIDEBAR: string
  ADMIN_TOKEN: string
  SNAPSHOT_TOKEN: string
  GITHUB_REPOSITORY: string
  GITHUB_TOKEN: string
}

export interface Selection {
  tier: Tier
  slug: string
  category?: string
  tagline?: string
}
export interface Sale {
  id: string
  time: number
  until: string
  state: "paid" | "refund_pending" | "refunded" | "partial"
  refundId?: string
  refundApi?: RefundApi
}
export interface Booking extends Selection {
  key: string
  docs: string
  reference: string
  subscription: string
  created: number
  checked: number
  starts?: string
  approved?: boolean
  conflict?: boolean
  providerStatus: string
  sales: Sale[]
}
export type Action = "review" | "rebuild" | "cancel" | "refund"
export interface Job {
  id: string
  key: string
  action: Action
  sale?: string
  retryAt: number
}
export interface Ledger {
  bookings: Booking[]
  events: string[]
  jobs: Job[]
}

export class Failure extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const day = 86400000
export const date = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10)
export const currentSale = (booking: Booking) =>
  booking.sales.find((s) => s.state === "paid" && date(s.time) <= date() && s.until >= date())
export const closed = (b: Booking) => ["CANCELLED", "EXPIRED"].includes(b.providerStatus)
export const renewing = (b: Booking) =>
  b.providerStatus === "ACTIVE" && b.approved !== false && !b.conflict

export function placement(b: Booking) {
  return {
    key: b.key,
    tier: b.tier,
    slug: b.slug,
    docs: b.docs,
    starts: b.starts,
    ...(b.category ? { category: b.category } : {}),
    ...(b.tagline ? { tagline: b.tagline } : {}),
  }
}
export function receipt(b: Booking) {
  if (b.sales.some((s) => s.state === "refund_pending")) return { status: "refund_pending" }
  const paid = currentSale(b)
  if (paid && b.approved !== false && !b.conflict)
    return { status: b.approved ? "active" : "pending", until: paid.until }
  if (b.sales[0]?.state === "refunded") return { status: "refunded" }
  if (b.sales[0]?.state === "partial") return { status: "refund_pending" }
  if (b.sales.length || b.providerStatus === "EXPIRED") return { status: "expired" }
  return { status: closed(b) ? "canceled" : "confirming" }
}

export function snapshot(ledger: Ledger) {
  return ledger.bookings.flatMap((b) => {
    const { status, until } = receipt(b)
    if (status !== "active" && status !== "pending") return []
    return [{ ...placement(b), status, until, renewing: renewing(b) }]
  })
}

export function available(ledger: Ledger, item: Selection, key?: string) {
  const occupying = snapshot(ledger).filter(
    (b) => b.key !== key && b.tier === item.tier && b.category === item.category,
  )
  return (
    occupying.length < tiers[item.tier].capacity && !occupying.some((b) => b.slug === item.slug)
  )
}

function objectKey(env: Environment) {
  if (env.PAYPAL_ENV !== "sandbox" && env.PAYPAL_ENV !== "live")
    throw Error("Invalid payment environment")
  return env.PAYPAL_ENV + "/inventory.json"
}
export async function read(env: Environment) {
  const record = await env.LEDGER.get(objectKey(env))
  const data: Ledger = record
    ? ((await record.json()) as Ledger)
    : { bookings: [], events: [], jobs: [] }
  return { data, etag: record?.httpEtag }
}

// The mutation may run again after a competing write. All network effects go through the outbox.
export async function change<T>(env: Environment, mutate: (data: Ledger) => T): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, etag } = await read(env)
    const before = JSON.stringify(data)
    const result = mutate(data)
    const body = JSON.stringify(data)
    if (body === before) return result
    const onlyIf = new Headers(etag ? { "if-match": etag } : { "if-none-match": "*" })
    try {
      if (await env.LEDGER.put(objectKey(env), body, { onlyIf })) return result
    } catch (error) {
      // Bursts against one R2 key may be throttled even when the ETag is current.
      if (!(error instanceof Error) || !/429|TooManyRequests|rate limit/i.test(error.message))
        throw error
      await new Promise((resolve) => setTimeout(resolve, 1100 + Math.random() * 300))
    }
  }
  throw new Failure(503, "Please retry shortly")
}

export function enqueue(data: Ledger, b: Booking, action: Action, sale?: string) {
  if (
    data.jobs.some((j) => j.key === b.key && j.action === action && j.sale === sale && !j.retryAt)
  )
    return
  data.jobs.push({ id: crypto.randomUUID(), key: b.key, action, sale, retryAt: 0 })
}

export function cancelAndRefund(data: Ledger, b: Booking, sales: Sale[]) {
  if (!closed(b) && !data.jobs.some((j) => j.key === b.key && j.action === "cancel"))
    enqueue(data, b, "cancel")
  for (const sale of sales) {
    if (sale.state !== "paid") continue
    sale.state = "refund_pending"
    enqueue(data, b, "refund", sale.id)
  }
}

export function decide(data: Ledger, key: string, approved: boolean) {
  const b = data.bookings.find((b) => b.key === key)
  if (!b?.starts) throw new Failure(404, "Unknown placement")
  if (b.approved === approved) return
  if (b.approved !== undefined || b.conflict || (approved && !currentSale(b)))
    throw new Failure(409, "Placement is no longer pending")
  b.approved = approved
  if (!approved) cancelAndRefund(data, b, b.sales)
  enqueue(data, b, "rebuild")
}
