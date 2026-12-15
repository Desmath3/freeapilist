import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import { pageFingerprints, writeIndexNow } from "../scripts/indexnow-pages.mjs"

const origin = "https://freeapilist.dev"
const api = "/api/rain/"
const weather = "/category/weather/"
const climate = "/category/climate/"
const index = "/categories/"

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "indexnow-pages-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = [api, "/api/wind/", weather, climate, index]
  const rows = [
    { slug: "rain", category: "weather", name: "Rain", terms: "Credit us", auth: "none" },
    { slug: "wind", category: "weather", name: "Wind", terms: "Free", auth: "key" },
  ]
  const bodies: Record<string, string> = {
    [api]: '<h1>Rain</h1><a href="https://example.org/docs">Docs</a><code>GET /rain</code>',
    [weather]: "<h1>Weather</h1><article>Rain</article><article>Wind</article>",
    [index]: '<a href="/category/weather/">Weather</a>',
  }
  const render = (path: string, main: string) =>
    `<head><title>Directory</title><meta name="description" content="Search">
      <link rel="canonical" href="${origin}${path}"><meta name="robots" content="index,follow">
      <script type="application/ld+json">{"@type":"BreadcrumbList"}</script>
    </head><body data-products="rain,wind"><aside>2 listings</aside><main>${main}</main></body>`

  function run(edit?: (html: string, path: string) => string) {
    const ignored = ["/", "/saved/", "/api/v1/apis.json", "/category/../", "/api/rain/?q=x"]
    const urls = [...paths, ...ignored].map((p) => origin + p).concat("https://example.org/api/x/")
    mkdirSync(join(root, "api/v1"), { recursive: true })
    writeFileSync(join(root, "api/v1/apis.json"), JSON.stringify(rows))
    writeFileSync(join(root, "sitemap.xml"), urls.map((url) => `<loc>${url}</loc>`).join(""))
    for (const path of paths) {
      mkdirSync(join(root, path), { recursive: true })
      const html = render(path, bodies[path] || "<h1>Other</h1>")
      writeFileSync(join(root, path, "index.html"), edit?.(html, path) ?? html)
    }
    return pageFingerprints(root)
  }

  const original = run()
  const changed = (edit?: Parameters<typeof run>[0]) => {
    const next = run(edit)
    return paths.filter((path) => next[path] !== original[path])
  }
  return { root, changed, original, bodies, rows, paths, run }
}

test("only canonical API and category sitemap pages get SHA-256 fingerprints", (t) => {
  const { original, paths, changed } = fixture(t)
  assert.deepEqual(Object.keys(original).sort(), [...paths].sort())
  for (const hash of Object.values(original)) assert.match(hash, /^[a-f0-9]{64}$/)
  assert.throws(
    () => changed((html) => html.replace("index,follow", "noindex,follow")),
    /indexable/,
  )
  assert.throws(() => changed((html) => html.replace(origin, "https://example.org")), /canonical/)
})

test("detects search metadata, links and rendered content independently of catalog changes", (t) => {
  const { changed } = fixture(t)
  for (const [path, text] of [
    [api, "/docs"],
    [api, "BreadcrumbList"],
    [api, "GET /rain"],
    [weather, "Weather"],
    [weather, "Wind"],
    [index, "Search"],
    [index, "Directory"],
    [index, "Weather"],
  ]) {
    assert.deepEqual(
      changed((html, p) => (p === path ? html.replace(text, "new") : html)),
      [path],
    )
  }
})

test("reviewed data changes follow the listing and its old and new categories", (t) => {
  const { changed, rows } = fixture(t)
  rows[0].terms = "New terms"
  assert.deepEqual(changed(), [api])
  rows[0].auth = "key"
  assert.deepEqual(changed(), [api, weather])
  rows[0].category = "climate"
  assert.deepEqual(changed(), [api, weather, climate])
})

test("a renamed listing replaces its old path and updates only its own category", (t) => {
  const { paths, run, rows, original } = fixture(t)
  rows[0].slug = "rainfall"
  paths[0] = "/api/rainfall/"
  const next = run()
  assert.ok(!(api in next))
  assert.ok("/api/rainfall/" in next)
  assert.notEqual(next[weather], original[weather])
  for (const path of [index, climate, "/api/wind/"]) assert.equal(next[path], original[path])
})

test("ignores global navigation, asset IDs, sponsors, related cards and listing order", (t) => {
  const { changed, rows, bodies } = fixture(t)
  rows.reverse()
  bodies[api] += '<details id="badge">Code</details><article>Related listing</article>'
  bodies[weather] = `<h1 id="random">Weather</h1><section id="category-promo">Paid</section>
    <article>Wind</article><article>Rain</article>`
  assert.deepEqual(
    changed((html) =>
      html
        .replace("rain,wind", "wind,rain,other")
        .replace("2 listings", "3 listings")
        .replace("<main>", '<main><script src="/app-hash.js"></script><svg id="new"></svg>'),
    ),
    [],
  )
})

test("only a public build publishes the key and its inventory never contains the key", (t) => {
  const { root, original } = fixture(t)
  const key = randomBytes(16).toString("hex")
  const env = { INDEXNOW_KEY: key, RAILWAY_GIT_COMMIT_SHA: "d".repeat(40) }
  const verification = join(root, key + ".txt")
  const manifest = join(root, "api/v1/indexnow.json")
  writeIndexNow(root, false, env)
  assert.ok(!existsSync(verification) && !existsSync(manifest))
  writeIndexNow(root, true, {})
  assert.ok(!existsSync(verification))
  assert.throws(() => writeIndexNow(root, true, { INDEXNOW_KEY: "../unsafe" }), /INDEXNOW_KEY/)
  writeIndexNow(root, true, env)
  assert.equal(readFileSync(verification, "utf8"), key)
  assert.deepEqual(JSON.parse(readFileSync(manifest, "utf8")), {
    revision: env.RAILWAY_GIT_COMMIT_SHA,
    pages: original,
  })
  assert.ok(!readFileSync(join(root, "sitemap.xml"), "utf8").includes(key))
})
