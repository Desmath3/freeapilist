import { isTier } from "../../src/lib/sponsor-config.ts"
import {
  Failure,
  available,
  change,
  decide,
  placement,
  read,
  receipt,
  snapshot,
  type Environment,
  type Selection,
} from "./ledger.ts"
import { checkoutEnabled, paypal, type Webhook } from "./paypal.ts"
import { loadCatalog, drain, reconcile, sync, webhook } from "./reconcile.ts"

interface Context {
  waitUntil(promise: Promise<unknown>): void
}
const invalid = () => new Failure(400, "Invalid request")
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function selection(value: Record<string, unknown>): Selection {
  const { tier, slug: product, category, tagline } = value
  if (
    !isTier(tier) ||
    typeof product !== "string" ||
    !slug.test(product) ||
    Object.keys(value).some((key) => !["tier", "slug", "category", "tagline"].includes(key))
  )
    throw invalid()
  if (
    tier === "category"
      ? typeof category !== "string" || !slug.test(category)
      : category !== undefined
  )
    throw invalid()
  if (
    tagline !== undefined &&
    (typeof tagline !== "string" || tagline.trim().length > 110 || /[\p{Cc}]/u.test(tagline))
  )
    throw invalid()
  return {
    tier,
    slug: product,
    ...(typeof category === "string" ? { category } : {}),
    ...(tagline?.trim() ? { tagline: tagline.trim() } : {}),
  }
}

async function readObject(req: Request, limit: number) {
  if (
    !req.body ||
    req.headers.get("content-type")?.split(";")[0].trim() !== "application/json" ||
    Number(req.headers.get("content-length")) > limit
  )
    throw invalid()
  // Check actual bytes even when a request has no Content-Length. Reject invalid
  // UTF-8 instead of replacing bytes in a signed notification.
  const reader = req.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
  let raw = ""
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw invalid()
      raw += decoder.decode(value, { stream: true })
    }
    raw += decoder.decode()
    const value = JSON.parse(raw)
    if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid()
    return { value: value as Record<string, unknown>, raw }
  } catch {
    void reader.cancel().catch(() => {})
    throw invalid()
  } finally {
    reader.releaseLock()
  }
}

async function body(req: Request) {
  return (await readObject(req, 4096)).value
}

function authorize(req: Request, token: string) {
  const auth = req.headers.get("Authorization")
  if (!token || !auth || auth.length !== token.length + 7) throw new Failure(401, "Unauthorized")
  const expected = "Bearer " + token
  let diff = 0
  for (let i = 0; i < auth.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i)
  if (diff) throw new Failure(401, "Unauthorized")
}

async function handle(req: Request, env: Environment, ctx: Context, path: string) {
  if (path === "/webhook" && req.method === "POST") {
    const { value, raw } = await readObject(req, 262144)
    const event = value as unknown as Webhook
    const api = paypal(env, { event, raw })
    await webhook(env, api, req.headers, event)
    ctx.waitUntil(drain(env, api))
    return { ok: true }
  }
  const api = paypal(env)
  if (path === "/checkout" && req.method === "POST") {
    if (!checkoutEnabled(env)) throw new Failure(503, "Checkout is currently paused")
    const order = selection(await body(req))
    const docs = (await loadCatalog(env))(order)
    if (!docs) throw invalid()
    if (!available((await read(env)).data, order))
      throw new Failure(409, "This placement is no longer available")
    const key = crypto.randomUUID()
    const reference = crypto.randomUUID()
    const { subscription, approvalUrl } = await api.create(order.tier, key)
    await change(env, (data) => {
      if (!available(data, order)) throw new Failure(409, "This placement is no longer available")
      if (data.bookings.some((b) => b.subscription === subscription))
        throw Error("Duplicate subscription")
      data.bookings.push({
        ...order,
        key,
        reference,
        subscription,
        docs,
        created: Date.now(),
        checked: 0,
        providerStatus: "APPROVAL_PENDING",
        sales: [],
      })
    })
    return { approvalUrl, reference }
  }
  if (path === "/status" && req.method === "POST") {
    const { reference } = await body(req)
    if (typeof reference !== "string") throw invalid()
    const b = (await read(env)).data.bookings.find((b) => b.reference === reference)
    if (!b) throw new Failure(404, "Unknown booking")
    if (receipt(b).status === "confirming" && b.checked < Date.now() - 10000) {
      ctx.waitUntil(
        sync(env, api, b)
          .then(() => drain(env, api))
          .catch(() => console.error("Payment confirmation will retry.")),
      )
    }
    return receipt(b)
  }
  if (path === "/snapshot" && req.method === "GET") {
    authorize(req, env.SNAPSHOT_TOKEN)
    return {
      bookings: snapshot((await read(env)).data),
      checkoutEnabled: checkoutEnabled(env),
      siteOrigin: env.SITE_ORIGIN,
      paypalEnvironment: env.PAYPAL_ENV,
    }
  }
  if (env.ADMIN_TOKEN && env.ADMIN_TOKEN === env.SNAPSHOT_TOKEN)
    throw Error("Credentials must be distinct")
  authorize(req, env.ADMIN_TOKEN)
  if (path === "/reconcile" && req.method === "POST") {
    await reconcile(env, api)
    return { ok: true }
  }
  const [, operation, key] = /^\/(placement|decision)\/([a-z0-9-]+)$/.exec(path) ?? []
  if (operation === "placement" && req.method === "GET") {
    const b = (await read(env)).data.bookings.find((b) => b.key === key)
    if (!b?.starts) throw new Failure(404, "Unknown placement")
    return placement(b)
  }
  if (operation === "decision" && req.method === "POST") {
    const { approved } = await body(req)
    if (typeof approved !== "boolean") throw invalid()
    await change(env, (data) => decide(data, key, approved))
    ctx.waitUntil(drain(env, api))
    return { ok: true }
  }
  throw new Failure(404, "Unknown route")
}

export default {
  async fetch(req: Request, env: Environment, ctx: Context) {
    const path = new URL(req.url).pathname
    const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" })
    try {
      const site = new URL(env.SITE_ORIGIN)
      const local =
        env.PAYPAL_ENV === "sandbox" &&
        site.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(site.hostname)
      if (site.origin !== env.SITE_ORIGIN || (site.protocol !== "https:" && !local))
        throw Error("Invalid site origin")
      if (path === "/checkout" || path === "/status") {
        if (req.headers.get("Origin") !== env.SITE_ORIGIN) throw new Failure(403, "Invalid origin")
        headers.set("Access-Control-Allow-Origin", env.SITE_ORIGIN)
        headers.set("Access-Control-Allow-Methods", "POST")
        headers.set("Access-Control-Allow-Headers", "Content-Type")
        if (req.method === "OPTIONS") return new Response(null, { status: 204, headers })
      }
      return Response.json(await handle(req, env, ctx, path), { headers })
    } catch (error) {
      const known = error instanceof Failure
      if (!known || error.status >= 422)
        console.error(
          "Sponsorship request needs attention. Check the private ledger and provider dashboard.",
        )
      return Response.json(
        { error: known ? error.message : "Payment service temporarily unavailable" },
        { status: known ? error.status : 503, headers },
      )
    }
  },
  async scheduled(_event: unknown, env: Environment) {
    await reconcile(env, paypal(env))
  },
}
