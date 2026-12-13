import assert from "node:assert/strict"
import test from "node:test"
import { checkRelease, readCatalog } from "../scripts/check-release.mjs"

const canonical = "https://freeapilist.dev"
const preview = "https://freeapilist-production.up.railway.app"
const catalog = "/api/v1/apis.json"
const missing = "/_freeapilist_missing_page_/"
const rows = [
  { slug: "open-meteo", name: "Open-Meteo", tags: ["weather"] },
  { slug: "updated", name: "Updated API" },
  { slug: "new-api", name: "New API" },
]
const changes = ["updated", "new-api", "removed"].map((slug) => "data/apis/" + slug + ".json")

function fixture(
  indexed = false,
  modify: (path: string, body: string, headers: Headers) => string = (_, body) => body,
) {
  const calls: string[] = []
  const delays: number[] = []
  const fetcher: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert.equal(url.origin, indexed ? canonical : preview)
    assert.equal(options?.redirect, "error")
    assert.equal(options?.credentials, "omit")
    assert.ok(options?.signal)
    const path = url.pathname
    calls.push(path)
    const headers = new Headers()
    let body
    let status = 200
    if (path === catalog) {
      body = JSON.stringify([...rows].reverse())
      headers.set("X-Robots-Tag", "noindex, follow")
    } else if (path === "/sitemap.xml") {
      body =
        "<urlset>" +
        ["/", "/category/weather/", ...rows.map((r) => "/api/" + r.slug + "/")]
          .map((p) => "<url><loc>" + canonical + p + "</loc></url>")
          .join("") +
        "</urlset>"
    } else if (path === "/robots.txt") {
      body = "User-agent: *\nAllow: /\nSitemap: " + canonical + "/sitemap.xml\n"
    } else {
      if (path === "/") headers.set("X-Content-Type-Options", "nosniff")
      if (path === missing || path === "/api/removed/") status = 404
      const visible = indexed && status === 200 && !["/saved/", "/compare/"].includes(path)
      body =
        '<head><link rel="canonical" href="' +
        canonical +
        path +
        '"><meta name="robots" content="' +
        (visible ? "index" : "noindex") +
        ',follow"></head>'
    }
    return new Response(modify(path, body, headers), { status, headers })
  }
  const wait = async (ms: number) => {
    delays.push(ms)
    return undefined
  }
  return { calls, delays, fetcher, wait, indexed }
}

test("preview and indexed production check changed routes, removals and canonical metadata", async () => {
  for (const indexed of [false, true]) {
    const opts = fixture(indexed)
    const total = await checkRelease(rows, changes, opts)
    const expected = [
      catalog,
      "/sitemap.xml",
      "/robots.txt",
      "/",
      "/api/open-meteo/",
      "/category/weather/",
      "/saved/",
      "/compare/",
      missing,
      "/api/new-api/",
      "/api/updated/",
      "/api/removed/",
    ]
    assert.equal(total, expected.length)
    assert.deepEqual(opts.calls.sort(), expected.sort())
    assert.deepEqual(opts.delays, [])
  }
})

test("same-size stale data fails closed without disclosing submitted text", async () => {
  const opts = fixture(false, (path, body) =>
    path === catalog ? body.replace("Updated API", "private data") : body,
  )
  await assert.rejects(checkRelease(rows, changes, opts), {
    message: catalog + " — Published catalog differs from HEAD",
  })
  assert.deepEqual(opts.delays, [5000, 15000])
})

test("only the stale resource is retried while deployment caches converge", async () => {
  let attempts = 0
  const opts = fixture(false, (path, body) =>
    path === "/api/updated/" && !attempts++ ? "<head></head>" : body,
  )
  await checkRelease(rows, changes, opts)
  assert.deepEqual(opts.delays, [5000])
  assert.equal(opts.calls.filter((path) => path === catalog).length, 1)
  assert.equal(attempts, 2)
})

test("large directory bodies do not count toward the HTML head budget", async () => {
  const opts = fixture(false, (path, body) => (path === "/" ? body + "a".repeat(300000) : body))
  await checkRelease(rows, changes, opts)
  assert.deepEqual(opts.delays, [])
})

test("rejects broken API pages and HTTP 200 fallbacks for missing and removed routes", async () => {
  for (const [target, status] of [
    ["/api/new-api/", 404],
    [missing, 200],
    ["/api/removed/", 200],
  ] as const) {
    const opts = fixture()
    const original = opts.fetcher
    opts.fetcher = async (input, init) =>
      new URL(String(input)).pathname === target
        ? new Response("<head></head>", { status })
        : original(input, init)
    await assert.rejects(checkRelease(rows, changes, opts), /Expected HTTP/)
  }
})

test("rejects missing release headers, incorrect canonical, robots and sitemap values", async () => {
  for (const [target, remove, failure] of [
    [catalog, "x-robots-tag", /X-Robots-Tag/],
    ["/", "x-content-type-options", /X-Content-Type-Options/],
    ["/api/updated/", canonical, /canonical URL/],
    ["/sitemap.xml", "/api/new-api/", /Sitemap/],
    ["/robots.txt", "Allow: /", /robots rules/],
    [missing, "noindex", /robots noindex/],
    ["/saved/", "noindex", /robots noindex/],
    ["/compare/", "noindex", /robots noindex/],
  ] as const) {
    const opts = fixture(true, (path, body, headers) => {
      if (path !== target) return body
      if (remove.startsWith("x-")) headers.delete(remove)
      return body.replace(remove, "")
    })
    await assert.rejects(checkRelease(rows, changes, opts), failure)
  }
})

test("untrusted paths cannot alter the destination and raw errors stay private", async () => {
  const opts = fixture()
  await assert.rejects(checkRelease(rows, ["data/apis/../redirect.json"], opts), /Invalid changed/)
  assert.deepEqual(opts.calls, [])
  opts.fetcher = async () => {
    throw Error("sensitive hostname")
  }
  await assert.rejects(checkRelease(rows, changes, opts), {
    message: catalog + " — Request or parsing failed",
  })
})

test("release script reads checkout listings without the Astro build", () => {
  const entries = readCatalog()
  assert(entries.some((row) => row.slug === "open-meteo"))
  assert(entries.every((row) => row.name.trim() === row.name))
})
