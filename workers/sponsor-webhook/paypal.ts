import project from "../../src/lib/project.json" with { type: "json" }
import { tiers, type Tier } from "../../src/lib/sponsor-config.ts"
import { Failure, day, type Booking, type Environment, type Sale } from "./ledger.ts"

interface Money {
  currency_code: string
  value: string
}
interface Payee {
  payee?: { merchant_id?: string }
  receiver_id?: string
}
export interface Plan extends Payee {
  id: string
  status: string
  billing_cycles: {
    frequency: { interval_unit: string; interval_count: number }
    tenure_type: string
    total_cycles: number
    pricing_scheme: { fixed_price?: Money }
  }[]
  taxes?: { percentage: string }
  payment_preferences?: {
    setup_fee?: Money
    auto_bill_outstanding?: boolean
    payment_failure_threshold?: number
  }
}
export interface Transaction extends Payee {
  id: string
  status: string
  time: string
  amount_with_breakdown?: { gross_amount?: Money }
}
export interface Subscription extends Payee {
  id: string
  custom_id: string
  plan_id: string
  status: string
  plan_overridden?: boolean
  quantity?: string
  billing_info?: { next_billing_time?: string }
}
export interface Webhook {
  id: string
  event_type: string
  resource: Payee & {
    id: string
    billing_agreement_id?: string
    sale_id?: string
    amount?: { total?: string; currency?: string }
  }
}

export function exact(money: Money | undefined, cents: number) {
  if (!money || money.currency_code !== "USD" || !/^\d+(?:\.\d{1,2})?$/.test(money.value))
    return false
  const [whole, fraction = ""] = money.value.split(".")
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0")) === cents
}

export function assertPlan(plan: Plan, id: string, tier: Tier) {
  const [cycle] = plan.billing_cycles
  const prefs = plan.payment_preferences
  const setup = prefs?.setup_fee
  if (
    plan.id !== id ||
    plan.status !== "ACTIVE" ||
    plan.billing_cycles.length !== 1 ||
    cycle.tenure_type !== "REGULAR" ||
    cycle.frequency.interval_unit !== "MONTH" ||
    cycle.frequency.interval_count !== 1 ||
    cycle.total_cycles !== 0 ||
    !exact(cycle.pricing_scheme.fixed_price, tiers[tier].priceCents) ||
    (setup && !exact(setup, 0)) ||
    Number(plan.taxes?.percentage ?? 0) !== 0 ||
    prefs?.auto_bill_outstanding !== false ||
    prefs.payment_failure_threshold !== 1
  )
    throw Error("Unexpected PayPal plan")
}

function planId(env: Environment, tier: Tier) {
  return {
    category: env.PAYPAL_PLAN_CATEGORY,
    sidebar: env.PAYPAL_PLAN_SIDEBAR,
    featured: env.PAYPAL_PLAN_FEATURED,
  }[tier]
}

export function checkoutEnabled(env: Environment) {
  const plans = [env.PAYPAL_PLAN_CATEGORY, env.PAYPAL_PLAN_FEATURED, env.PAYPAL_PLAN_SIDEBAR]
  return (
    env.CHECKOUT_ENABLED === "true" &&
    env.PAYPAL_ENV === (env.SITE_ORIGIN === project.site ? "live" : "sandbox") &&
    ["v1", "v2"].includes(env.PAYPAL_REFUND_API ?? "v2") &&
    plans.every((p) => /^P-[A-Z0-9]+$/.test(p)) &&
    new Set(plans).size === 3 &&
    !!(
      env.PAYPAL_CLIENT_ID &&
      env.PAYPAL_CLIENT_SECRET &&
      env.PAYPAL_MERCHANT_ID &&
      env.PAYPAL_WEBHOOK_ID &&
      env.GITHUB_TOKEN &&
      env.GITHUB_REPOSITORY &&
      env.ADMIN_TOKEN &&
      env.SNAPSHOT_TOKEN &&
      env.ADMIN_TOKEN !== env.SNAPSHOT_TOKEN
    )
  )
}

export function assertMerchant(env: Environment, record: Payee) {
  // First-party OAuth and the merchant's plan scope all reads. Also check explicit payee fields
  // when the endpoint supplies them. A subscriber's payer ID identifies the buyer.
  if (
    !env.PAYPAL_MERCHANT_ID ||
    [record.payee?.merchant_id, record.receiver_id].some(
      (id) => id && id !== env.PAYPAL_MERCHANT_ID,
    )
  )
    throw Error("Unexpected PayPal merchant")
}

export function paypal(env: Environment, notification?: { event: Webhook; raw: string }) {
  const sandbox = env.PAYPAL_ENV === "sandbox"
  if (!sandbox && env.PAYPAL_ENV !== "live") throw Error("Invalid payment environment")
  const base = sandbox ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com"
  const approvalHost = sandbox ? "www.sandbox.paypal.com" : "www.paypal.com"
  let token: Promise<string> | undefined
  async function authenticate() {
    if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw Error("Missing credentials")
    const response = await fetch(base + "/v1/oauth2/token", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Basic " + btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    })
    if (!response.ok) throw Error("PayPal authentication failed")
    const result = (await response.json()) as { access_token: string }
    if (!result.access_token) throw Error("Missing PayPal token")
    return result.access_token
  }
  async function request<T>(path: string, body?: object | string, requestId?: string): Promise<T> {
    token ??= authenticate()
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: "Bearer " + (await token),
        "Content-Type": "application/json",
        ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
        ...(body && path.startsWith("/v2/") ? { Prefer: "return=representation" } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
    if (!res.ok) throw Error("PayPal request failed")
    return (res.status === 204 ? undefined : await res.json()) as T
  }

  const subscriptionPath = (id: string) => "/v1/billing/subscriptions/" + encodeURIComponent(id)
  const customId = (key: string) => env.PAYPAL_MERCHANT_ID + ":" + key

  async function details(b: Booking) {
    const sub = await request<Subscription>(subscriptionPath(b.subscription))
    assertMerchant(env, sub)
    if (
      sub.id !== b.subscription ||
      sub.plan_id !== planId(env, b.tier) ||
      sub.custom_id !== customId(b.key) ||
      sub.plan_overridden ||
      (sub.quantity && sub.quantity !== "1")
    )
      throw Error("Unexpected subscription details")
    return sub
  }

  return {
    async create(tier: Tier, key: string) {
      const id = planId(env, tier)
      const plan = await request<Plan>("/v1/billing/plans/" + encodeURIComponent(id))
      assertMerchant(env, plan)
      assertPlan(plan, id, tier)
      const returnTo = env.SITE_ORIGIN + "/sponsor/return/?result="
      const sub = await request<{ id: string; links: { rel: string; href: string }[] }>(
        "/v1/billing/subscriptions",
        {
          plan_id: id,
          custom_id: customId(key),
          application_context: {
            brand_name: "FreeAPIList",
            shipping_preference: "NO_SHIPPING",
            user_action: "SUBSCRIBE_NOW",
            return_url: returnTo + "success",
            cancel_url: returnTo + "cancel",
          },
        },
        key,
      )
      const approval = sub.links.find((link) => link.rel === "approve")
      if (!approval || !/^I-[A-Z0-9]+$/.test(sub.id)) throw Error("Invalid approval")
      const url = new URL(approval.href)
      if (url.origin !== "https://" + approvalHost || url.username || url.password)
        throw Error("Unexpected PayPal origin")
      return { subscription: sub.id, approvalUrl: url.href }
    },
    async verify(headers: Headers, event: Webhook) {
      if (!notification || notification.event !== event)
        throw new Failure(400, "Missing webhook body")
      const fields = [
        "transmission_id",
        "transmission_time",
        "transmission_sig",
        "auth_algo",
        "cert_url",
      ]
      const signature = Object.fromEntries(
        fields.map((field) => [field, headers.get("paypal-" + field.replaceAll("_", "-"))]),
      )
      if (!env.PAYPAL_WEBHOOK_ID || !Object.values(signature).every(Boolean))
        throw new Failure(401, "Missing signature")
      // PayPal verifies the original JSON, including whitespace and escape sequences.
      // readObject has already checked that raw is exactly one JSON object.
      const metadata = JSON.stringify({ ...signature, webhook_id: env.PAYPAL_WEBHOOK_ID })
      const verification = await request<{ verification_status: string }>(
        "/v1/notifications/verify-webhook-signature",
        metadata.slice(0, -1) + ',"webhook_event":' + notification.raw + "}",
      )
      if (verification.verification_status !== "SUCCESS")
        throw new Failure(401, "Invalid signature")
      assertMerchant(env, event.resource)
    },
    async inspect(b: Booking) {
      const sub = await details(b)
      if (sub.status === "APPROVAL_PENDING" || sub.status === "APPROVED") return { sub, txs: [] }
      const end = Date.now()
      const times = new URLSearchParams({
        start_time: new Date(end - 62 * day).toISOString(),
        end_time: new Date(end).toISOString(),
      })
      const result = await request<{ transactions?: Transaction[] }>(
        subscriptionPath(b.subscription) + "/transactions?" + times,
      )
      const txs = result.transactions ?? []
      for (const tx of txs) assertMerchant(env, tx)
      return { sub, txs }
    },
    async cancel(b: Booking, id: string) {
      const { status } = await details(b)
      if (status !== "CANCELLED" && status !== "EXPIRED")
        await request(
          subscriptionPath(b.subscription) + "/cancel",
          { reason: "This placement could not be approved or is no longer available." },
          id,
        )
    },
    async refund(sale: Sale, id: string, tier: Tier) {
      if (sale.refundApi === "v2") {
        type Capture = Payee & { id: string; amount: Money; status: string }
        type Refund = Capture & { links?: { rel: string; href: string }[] }
        const path = "/v2/payments/captures/" + encodeURIComponent(sale.id)
        let refund: Refund
        if (sale.refundId) {
          refund = await request<Refund>(
            "/v2/payments/refunds/" + encodeURIComponent(sale.refundId),
          )
          if (refund.id !== sale.refundId) throw Error("Unmatched refund")
        } else {
          const capture = await request<Capture>(path)
          assertMerchant(env, capture)
          if (
            capture.id !== sale.id ||
            capture.status !== "COMPLETED" ||
            !exact(capture.amount, tiers[tier].priceCents)
          )
            throw Error("Unverified PayPal capture")
          refund = await request<Refund>(path + "/refund", {}, id)
        }
        assertMerchant(env, refund)
        const parent = refund.links?.find((link) => link.rel === "up")
        if (parent && new URL(parent.href).pathname !== path) throw Error("Unmatched capture")
        return refund
      }
      if (sale.refundApi !== "v1") throw Error("Invalid refund configuration")
      // Merchants with sale-only subscriptions can explicitly select the legacy sale resource.
      type Refund = {
        id: string
        state: string
        sale_id: string
        amount: { total: string; currency: string }
      }
      const result = await (sale.refundId
        ? request<Refund>("/v1/payments/refund/" + encodeURIComponent(sale.refundId))
        : request<Refund>("/v1/payments/sale/" + encodeURIComponent(sale.id) + "/refund", {}, id))
      if (result.sale_id !== sale.id || (sale.refundId && result.id !== sale.refundId))
        throw Error("Unmatched refund")
      return {
        id: result.id,
        status: result.state.toUpperCase(),
        amount: { value: result.amount.total, currency_code: result.amount.currency },
      }
    },
  }
}

export type PayPal = ReturnType<typeof paypal>
