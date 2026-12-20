// Exercise the real Worker snapshot and static build together without a network account.
// Isolate the editorial fixture so this check never edits the production approval file.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { join, resolve } from "node:path"
import worker from "../workers/sponsor-webhook/index.ts"
import { date, day, placement } from "../workers/sponsor-webhook/ledger.ts"

mkdirSync(".astro", { recursive: true })
const workspace = mkdtempSync(join(resolve(".astro"), "sponsor-build-"))
const token = randomUUID()
const now = Date.now()
function booking(tier, slug, status = "active") {
  const expired = status === "expired"
  const { docs, category } = JSON.parse(readFileSync("data/apis/" + slug + ".json"))
  return {
    key: randomUUID(),
    tier,
    slug,
    docs,
    ...(tier === "category" ? { category } : {}),
    ...(status === "pending" ? {} : { approved: true }),
    starts: date(now - (expired ? 40 : 5) * day),
    created: now - 45 * day,
    checked: now,
    providerStatus: "ACTIVE",
    subscription: randomUUID(),
    reference: randomUUID(),
    sales: [
      {
        id: randomUUID(),
        time: now - (expired ? 40 : 5) * day,
        until: date(now + (expired ? -10 : 25) * day),
        state: "paid",
      },
    ],
  }
}
const featured = booking("featured", "frankfurter")
const pending = booking("featured", "github-rest", "pending")
const sidebar = booking("sidebar", "github-rest")
const weather = booking("category", "open-meteo")
const expired = booking("featured", "weatherapi", "expired")
const bookings = [featured, pending, sidebar, weather, expired]
const privateValues = [
  token,
  ...bookings.flatMap((b) => [b.subscription, b.reference, b.sales[0].id]),
  pending.key,
  expired.key,
]
const env = {
  PAYPAL_ENV: "sandbox",
  CHECKOUT_ENABLED: "true",
  SITE_ORIGIN: "https://site.example",
  SNAPSHOT_TOKEN: token,
  PAYPAL_CLIENT_ID: "fixture",
  PAYPAL_CLIENT_SECRET: "fixture",
  PAYPAL_MERCHANT_ID: "fixture",
  PAYPAL_WEBHOOK_ID: "fixture",
  PAYPAL_PLAN_CATEGORY: "P-ONE",
  PAYPAL_PLAN_FEATURED: "P-FIVE",
  PAYPAL_PLAN_SIDEBAR: "P-TEN",
  ADMIN_TOKEN: randomUUID(),
  GITHUB_REPOSITORY: "fixture/site",
  GITHUB_TOKEN: "fixture",
  LEDGER: {
    get: async () => ({
      httpEtag: '"mock"',
      json: async () => ({ bookings, events: [], jobs: [] }),
    }),
  },
}
let unavailable = false,
  calls = 0
const server = createServer(async (req, res) => {
  calls++
  if (unavailable) {
    res.writeHead(503).end()
    return
  }
  const response = await worker.fetch(
    new Request("http://localhost" + req.url, { headers: req.headers }),
    env,
    {},
  )
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text())
})
try {
  for (const path of [
    "src",
    "data",
    "public",
    "astro.config.mjs",
    "package.json",
    "Staticfile",
    "tsconfig.json",
    "scripts/audit.mjs",
    "scripts/indexnow-pages.mjs",
    "scripts/review-policy.mjs",
    "scripts/stage.py",
  ])
    cpSync(path, join(workspace, path), { recursive: true })
  symlinkSync(resolve("node_modules"), join(workspace, "node_modules"), "junction")
  const approvals = JSON.parse(readFileSync("data/sponsors.json")).placements.filter((p) => p.house)
  for (const b of bookings.filter((b) => b.approved))
    approvals.push({ ...placement(b), house: false })
  writeFileSync(join(workspace, "data/sponsors.json"), JSON.stringify({ placements: approvals }))
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const origin = "http://127.0.0.1:" + server.address().port
  let catalog
  for (const mode of ["paid", "offline", "invalid-origin", "wrong-environment"]) {
    calls = 0
    unavailable = mode === "offline" || mode === "invalid-origin"
    const child = spawn(process.execPath, [resolve("node_modules/astro/bin/astro.mjs"), "build"], {
      cwd: workspace,
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ASTRO_TELEMETRY_DISABLED: "1",
        SITE_ORIGIN: mode === "wrong-environment" ? "https://freeapilist.dev" : env.SITE_ORIGIN,
        SPONSOR_WORKER_URL: mode === "invalid-origin" ? "invalid" : origin,
        SNAPSHOT_TOKEN: token,
      },
    })
    assert.equal(await new Promise((r) => child.on("exit", r)), 0, mode + " build failed")
    assert.equal(calls, mode === "invalid-origin" ? 0 : 1)
    const output = join(workspace, "dist")
    const read = (file) => readFileSync(join(output, file), "utf8")
    const inventory = JSON.parse(read("api/v1/sponsorships.json"))
    catalog ??= read("api/v1/apis.json")
    assert.equal(read("api/v1/apis.json"), catalog)
    const count = new Set(JSON.parse(catalog).map((a) => a.category)).size
    const disabled = mode !== "paid"
    assert.equal(inventory.checkoutEnabled, !disabled)
    assert.deepEqual(
      inventory.published,
      disabled ? [] : [featured.key, weather.key, sidebar.key].sort(),
    )
    const home = read("index.html")
    const category = read("category/weather/index.html")
    assert.equal(home.includes(featured.key), !disabled)
    assert.equal(home.includes(sidebar.key), !disabled)
    assert(!home.includes(weather.key))
    assert.equal(category.includes(weather.key), !disabled)
    assert(!category.includes("/sponsor/book/?tier=category"))
    assert.equal(read("sponsor/index.html").includes("Check back later"), disabled)
    if (!disabled) {
      assert.deepEqual(inventory.available, { featured: 1, category: count - 1, sidebar: 0 })
      // Browsers keep the first rel attribute, even if a later one contains noopener.
      for (const [page, booking] of [
        [home, featured],
        [home, sidebar],
        [category, weather],
      ]) {
        const link = page
          .match(/<a\s[^>]*>/g)
          .find((tag) => tag.includes('href="' + booking.docs + '"') && tag.includes("sponsored"))
        assert.deepEqual(link?.match(/\srel="[^"]*"/g), [' rel="sponsored noopener"'], booking.tier)
      }
      execFileSync(process.execPath, ["scripts/audit.mjs"], {
        cwd: workspace,
        env: { SNAPSHOT_TOKEN: token },
      })
    }
    for (const file of readdirSync(output, { recursive: true })) {
      if (!statSync(join(output, file)).isFile()) continue
      const contents = read(file)
      assert(!privateValues.some((v) => contents.includes(v)), "Unexpected billing data in " + file)
    }
    console.log("Verified " + mode + " build and public output.")
  }
} finally {
  server.close()
  rmSync(workspace, { recursive: true, force: true })
}
