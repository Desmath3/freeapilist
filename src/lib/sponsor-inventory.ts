import { z } from "zod"
import project from "./project.json" with { type: "json" }
import type { API } from "./schema.ts"
import { tiers, tierIds, type Tier } from "./sponsor-config.ts"

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const fields = {
  key: slug.max(100),
  tier: z.enum(tierIds),
  slug,
  category: slug.optional(),
  tagline: z
    .string()
    .trim()
    .min(1)
    .max(110)
    .regex(/^[^\p{Cc}]+$/u)
    .optional(),
  starts: z.iso.date(),
}
const docs = z.url({ protocol: /^https$/ })
export const publicPlacement = z.strictObject({ ...fields, docs })
const entry = z.strictObject({
  ...fields,
  docs: docs.optional(),
  house: z.boolean(),
  until: z.iso.date().optional(),
})
const approvalFile = z.strictObject({ placements: z.array(entry) })
const booking = z.strictObject({
  ...fields,
  docs,
  until: z.iso.date(),
  status: z.enum(["pending", "active"]),
  renewing: z.boolean(),
})
const snapshotSchema = z.strictObject({ bookings: z.array(booking), checkoutEnabled: z.boolean() })
type Booking = z.infer<typeof booking>
type Entry = z.infer<typeof entry>
export type Placement = Entry & { api: API }
export type BillingSnapshot = z.infer<typeof snapshotSchema>
export const offline: BillingSnapshot = { bookings: [], checkoutEnabled: false }

function validate(rows: (Booking | Entry)[], catalog: Map<string, API>) {
  const keys = new Set<string>()
  for (const r of rows) {
    const a = catalog.get(r.slug)
    if (!a) throw Error("Unknown sponsored API " + r.slug)
    if ((!("house" in r && r.house) || r.docs !== undefined) && r.docs !== a.docs)
      throw Error("Sponsor destination requires a new review")
    if (keys.has(r.key)) throw Error("Duplicate sponsorship key")
    keys.add(r.key)
    if ((r.tier === "category" ? a.category : undefined) !== r.category)
      throw Error("Incorrect placement category")
    if (r.until && r.starts > r.until) throw Error("Invalid sponsorship date range")
    if ("house" in r && r.house && r.tier !== "featured")
      throw Error("Only homepage house picks are supported")
  }
  // Open-ended approvals are editorial records. Only the private billing snapshot
  // can tell whether they still occupy a spot after a cancellation or renewal.
  const windows = rows.filter((r) => r.until && !("house" in r && r.house))
  for (const r of windows) {
    const overlapping = windows.filter(
      (w) =>
        w.tier === r.tier &&
        w.category === r.category &&
        w.starts <= r.starts &&
        w.until! >= r.starts,
    )
    if (
      overlapping.length > tiers[r.tier].capacity ||
      new Set(overlapping.map((w) => w.slug)).size !== overlapping.length
    )
      throw Error("Overlapping or duplicate sponsorships exceed inventory")
  }
}

export function resolveSponsors(
  apis: API[],
  approvals: unknown,
  snapshot: unknown,
  today = new Date().toISOString().slice(0, 10),
) {
  const catalog = new Map(apis.map((a) => [a.slug, a]))
  const { placements } = approvalFile.parse(approvals)
  const { bookings, checkoutEnabled } = snapshotSchema.parse(snapshot)
  validate(placements, catalog)
  validate(bookings, catalog)
  const current = (r: Entry | Booking) => r.starts <= today && (!r.until || today <= r.until)
  const occupied = bookings.filter(current)
  const active = new Map(occupied.filter((b) => b.status === "active").map((b) => [b.key, b]))
  const eligible: Placement[] = []
  for (const r of placements.filter(current)) {
    const paid = active.get(r.key)
    if (
      !r.house &&
      (!paid ||
        paid.slug !== r.slug ||
        paid.tier !== r.tier ||
        paid.category !== r.category ||
        paid.tagline !== r.tagline)
    )
      continue
    eligible.push({ ...r, api: catalog.get(r.slug)! })
  }
  const featured: Placement[] = []
  const categories: Partial<Record<string, Placement>> = Object.create(null)
  let sidebar: Placement | undefined
  for (const r of eligible.sort((a, b) => Number(a.house) - Number(b.house))) {
    if (r.tier === "sidebar") sidebar = r
    if (r.tier === "category") categories[r.category!] = r
    if (
      r.tier === "featured" &&
      featured.length < tiers.featured.capacity &&
      !featured.some((p) => p.slug === r.slug)
    )
      featured.push(r)
  }
  const bookedCategories = new Set(occupied.map((b) => b.category))
  const openCategories = [...new Set(apis.map((a) => a.category))].filter(
    (c) => !bookedCategories.has(c),
  )
  const available = {
    category: openCategories.length,
    featured: tiers.featured.capacity - occupied.filter((b) => b.tier === "featured").length,
    sidebar: tiers.sidebar.capacity - occupied.filter((b) => b.tier === "sidebar").length,
  }
  const nextOpening: Partial<Record<Tier, string>> = {}
  for (const id of tierIds) {
    const last = occupied
      .filter((b) => b.tier === id && !b.renewing)
      .map((b) => b.until)
      .sort()[0]
    if (last && !available[id])
      nextOpening[id] = new Date(Date.parse(last) + 86400000).toISOString().slice(0, 10)
  }
  return {
    featured,
    sidebar,
    categories,
    openCategories,
    available,
    nextOpening,
    checkoutEnabled,
    bookedFeatured: occupied.filter((b) => b.tier === "featured").map((b) => b.slug),
  }
}

export function publicInventory(state: ReturnType<typeof resolveSponsors>) {
  const published = [...state.featured, state.sidebar, ...Object.values(state.categories)]
    .flatMap((p) => (p && !p.house ? [p.key] : []))
    .sort()
  return { available: state.available, published, checkoutEnabled: state.checkoutEnabled }
}

export function workerOrigin(value: string) {
  const url = new URL(value)
  const local =
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.protocol === "http:"
  if (
    (url.protocol !== "https:" && !local) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Expected a secure payment service origin")
  return url.origin
}

const privateSnapshot = snapshotSchema.extend({
  paypalEnvironment: z.enum(["live", "sandbox"]),
  siteOrigin: z.string(),
})

// A valid read token alone cannot identify the site or the PayPal account mode.
// Drop the routing fields before resolving placements or building the public feed.
export function snapshotForSite(value: unknown, site: string = project.site): BillingSnapshot {
  const { siteOrigin, paypalEnvironment, ...snapshot } = privateSnapshot.parse(value)
  const origin = workerOrigin(site)
  if (siteOrigin !== origin || paypalEnvironment !== (origin === project.site ? "live" : "sandbox"))
    throw Error("Payment environment or site mismatch")
  return snapshot
}

export async function readSnapshot(
  origin: string,
  token: string,
  request: typeof fetch = fetch,
  site: string = project.site,
) {
  const response = await request(workerOrigin(origin) + "/snapshot", {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
    redirect: "error",
  })
  if (!response.ok) throw Error("Payment service unavailable")
  return snapshotForSite(await response.json(), site)
}
