import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  publicInventory,
  resolveSponsors,
  readSnapshot,
  workerOrigin,
} from "../src/lib/sponsor-inventory.ts"
import { product } from "../src/lib/schema.ts"

const apis = ["proweblook-geoip", "open-meteo", "github-rest", "frankfurter", "weatherapi"].map(
  (slug) => product.parse(JSON.parse(readFileSync("data/apis/" + slug + ".json", "utf8"))),
)
const house = {
  key: "house-proweblook",
  tier: "featured",
  slug: "proweblook-geoip",
  house: true,
  starts: "2026-01-01",
}
const today = "2026-12-11"
function order(slug: string, tier = "featured") {
  const category = tier === "category" ? { category: "weather" } : {}
  const docs = apis.find((a) => a.slug === slug)!.docs
  return { key: tier + "-" + slug, slug, docs, tier, starts: today, ...category }
}
function hold(row: ReturnType<typeof order>, status = "active") {
  return { ...row, until: "2027-01-10", status, renewing: true }
}
const book = order("open-meteo")
const approved = { ...book, house: false }
const snapshot = (bookings: unknown[]) => ({ bookings, checkoutEnabled: true })
test("house inventory stays available, pending orders hold a spot without publishing", () => {
  const result = resolveSponsors(
    apis,
    { placements: [house, approved] },
    snapshot([hold(book, "pending")]),
    today,
  )
  assert.deepEqual(
    result.featured.map((p) => p.slug),
    ["proweblook-geoip"],
  )
  assert.deepEqual(publicInventory(result), {
    available: { featured: 2, category: 4, sidebar: 1 },
    published: [],
    checkoutEnabled: true,
  })
  assert.equal(
    resolveSponsors(apis, { placements: [house] }, snapshot([]), today).available.featured,
    3,
  )
})
test("publish only paid, approved entries with exact creative and inclusive UTC dates", () => {
  const placements = [house, approved]
  const active = hold(book)
  const show = (row: unknown, date = today) =>
    resolveSponsors(apis, { placements }, snapshot([row]), date).featured.map((p) => p.slug)
  assert.deepEqual(show(active), ["open-meteo", "proweblook-geoip"])
  assert.deepEqual(show(active, active.until), ["open-meteo", "proweblook-geoip"])
  assert.deepEqual(show(active, "2027-01-11"), ["proweblook-geoip"])
  assert.deepEqual(show(active, "2026-12-10"), ["proweblook-geoip"])
  assert.deepEqual(show({ ...active, tagline: "Unreviewed replacement" }), ["proweblook-geoip"])
  assert.deepEqual(
    resolveSponsors(apis, { placements }, snapshot([]), today).featured.map((x) => x.slug),
    [house.slug],
  )
})
test("paid approvals and billing records must bind to the reviewed destination", () => {
  for (const docs of [undefined, "https://changed.example", "http://example.org"]) {
    assert.throws(() =>
      resolveSponsors(apis, { placements: [{ ...approved, docs }] }, snapshot([]), today),
    )
    assert.throws(() =>
      resolveSponsors(apis, { placements: [approved] }, snapshot([{ ...hold(book), docs }]), today),
    )
  }
})
test("three paid home entries replace the house pick and preserve organic ordering", () => {
  const rows = ["open-meteo", "github-rest", "frankfurter"].map((s) => order(s))
  const before = apis.map((a) => a.slug)
  const s = resolveSponsors(
    apis,
    { placements: [house, ...rows.map((r) => ({ ...r, house: false }))] },
    snapshot(rows.map((r) => hold(r))),
    today,
  )
  assert.deepEqual(
    s.featured.map((p) => p.slug),
    rows.map((r) => r.slug),
  )
  assert.deepEqual(
    apis.map((a) => a.slug),
    before,
  )
  assert.equal(s.available.featured, 0)
  assert.equal(s.nextOpening.featured, undefined)
  assert.equal(publicInventory(s).published.length, 3)
})
test("category and sidebar exclusivity, deduplication and reliable reopening dates", () => {
  const category = order("open-meteo", "category"),
    sidebar = order("github-rest", "sidebar")
  const duplicateHouse = order(house.slug)
  const rows = [category, sidebar, duplicateHouse]
  const result = resolveSponsors(
    apis,
    { placements: [house, ...rows.map((r) => ({ ...r, house: false }))] },
    snapshot(rows.map((r) => ({ ...hold(r), renewing: false }))),
    today,
  )
  assert.equal(result.sidebar?.api.slug, "github-rest")
  assert.equal(result.categories.weather?.api.slug, "open-meteo")
  assert(!result.openCategories.includes("weather"))
  assert.equal(result.nextOpening.sidebar, "2027-01-11")
  assert.equal(result.featured.length, 1)
  assert.equal(result.featured[0].house, false)
  assert.deepEqual(result.available, { category: 3, sidebar: 0, featured: 2 })
})
test("reject invalid sponsor content, duplicate IDs, and conflicting exclusive schedules", () => {
  const slot = { ...order("open-meteo", "category"), house: false, until: "2027-01-01" }
  for (const placements of [
    [{ ...house, slug: "missing" }],
    [{ ...house, price: 1 }],
    [{ ...house, starts: "2026-02-30" }],
    [{ ...slot, category: "finance" }],
    [{ ...slot, until: "2026-12-01" }],
    [{ ...house, tagline: "a".repeat(111) }],
    [house, house],
    [slot, { ...slot, slug: "weatherapi", key: "different", starts: slot.until }],
  ])
    assert.throws(() => resolveSponsors(apis, { placements }, snapshot([]), today))
  assert.throws(() =>
    resolveSponsors(
      apis,
      { placements: [] },
      snapshot([hold(order("open-meteo", "category")), hold(order("weatherapi", "category"))]),
      today,
    ),
  )
})
test("snapshot requests stay private, reject bad origins and fail closed on unavailable services", async () => {
  assert.throws(() => workerOrigin("https://alice:password@example.com"))
  assert.throws(() => workerOrigin("http://insecure.example"))
  assert.throws(() => workerOrigin("https://example.com/?token=x"))
  assert.equal(workerOrigin("https://billing.example/"), "https://billing.example")
  const good = await readSnapshot("https://billing.example", "secret", async (url, init) => {
    assert.equal(url, "https://billing.example/snapshot")
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer secret")
    assert.equal(init?.redirect, "error")
    return Response.json({
      ...snapshot([]),
      siteOrigin: "https://freeapilist.dev",
      paypalEnvironment: "live",
    })
  })
  assert.deepEqual(good, snapshot([]))
  const sandbox = {
    ...snapshot([]),
    siteOrigin: "https://staging.freeapilist.dev",
    paypalEnvironment: "sandbox",
  }
  const read = (body: unknown, site?: string) =>
    readSnapshot("https://billing.example", "secret", async () => Response.json(body), site)
  assert.deepEqual(await read(sandbox, sandbox.siteOrigin), snapshot([]))
  await assert.rejects(read(sandbox))
  await assert.rejects(read({ ...sandbox, siteOrigin: "https://freeapilist.dev" }))
  await assert.rejects(read({ ...sandbox, paypalEnvironment: "live" }, sandbox.siteOrigin))
  await assert.rejects(read(sandbox, "https://other.example"))
  await assert.rejects(read(snapshot([])))
  await assert.rejects(
    readSnapshot(
      "https://billing.example",
      "token",
      async () => new Response("unavailable", { status: 502 }),
    ),
  )
})
