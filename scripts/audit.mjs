import { readFileSync, existsSync, readdirSync, lstatSync } from "node:fs"
import { join, resolve } from "node:path"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import project from "../src/lib/project.json" with { type: "json" }
import { writeIndexNow } from "./indexnow-pages.mjs"
const root = resolve("dist")
const origin = project.site
assert.equal(new URL(origin).origin, origin, "Use a canonical origin without a path")
assert.ok(origin.startsWith("https://"), "Use the HTTPS site origin")
const read = (path) => readFileSync(join(root, path), "utf8")
for (const [notice, module] of [
  ["inter", "@fontsource-variable/inter"],
  ["lucide", "@lucide/astro"],
]) {
  assert.equal(
    read("third-party/" + notice + ".txt"),
    readFileSync("node_modules/" + module + "/LICENSE", "utf8"),
    "Review the " + notice + " license notice",
  )
}
const noticeHash = createHash("sha256").update(read("third-party/public-apis.txt")).digest("hex")
assert.ok(
  readFileSync("scripts/stage.py", "utf8").includes('MIT_SHA256 = "' + noticeHash + '"'),
  "Review the public-apis license notice",
)
const entries = readdirSync(root, { recursive: true })
assert.match(
  readFileSync("Staticfile", "utf8"),
  /^index_fallback: false\s*$/,
  "Disable homepage fallback",
)
const headers = read("_headers").replaceAll("\r\n", "\n")
for (const [route, header] of [
  ["/api/v1/*", "X-Robots-Tag: noindex, follow"],
  ["/sponsor/return/*", "Referrer-Policy: no-referrer"],
  ["/sponsor/return/*", "X-Robots-Tag: noindex, follow"],
  ["/*", "X-Content-Type-Options: nosniff"],
]) {
  assert.ok(
    headers.split(/\n(?=\S)/).some((section) => {
      const [name, ...values] = section.split("\n")
      return name === route && values.some((v) => v.trim() === header)
    }),
    "Missing required header for " + route + " " + header,
  )
}
const forbidden =
  /(?:^|\/)(?:\.git|\.private|\.env(?:\..*)?|\.dev\.vars.*|\.npmrc|\.ssh|\.wrangler|\.railway|[^/]+\.(?:sqlite3?(?:-\w+)?|csv|jsonl|key|pem|p12|pfx))($|\/)/i
const marker =
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|\b(?:gh[pousr]_[\w-]{30,}|github_pat_[\w-]{50,}|AKIA[A-Z\d]{16})\b/
for (const entry of entries) {
  const info = lstatSync(join(root, entry))
  assert.ok(
    !info.isSymbolicLink() && !forbidden.test(entry.replaceAll("\\", "/")),
    "Unexpected private file or symlink in build",
  )
  if (!info.isFile() || !/\.(?:html|m?js|css|json|map|txt|svg|xml)$/i.test(entry)) continue
  const body = read(entry)
  assert.ok(!marker.test(body), "Credential marker in generated output")
  for (const key of [
    "INDEXNOW_KEY",
    "SNAPSHOT_TOKEN",
    "ADMIN_TOKEN",
    "RAILWAY_TOKEN",
    "PAYPAL_CLIENT_SECRET",
  ]) {
    const value = process.env[key]
    if (value && value.length >= 8)
      assert.ok(!body.includes(value), "Private configuration in generated output")
  }
}
const files = entries.filter((path) => path.endsWith("index.html"))
const sitemap = read("sitemap.xml")
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
const catalog = JSON.parse(read("api/v1/apis.json"))
const inputs = readdirSync("data/apis")
  .filter((f) => f.endsWith(".json"))
  .sort()
assert.deepEqual(catalog.map((a) => a.slug + ".json").sort(), inputs)
assert.ok(catalog.length >= 100, "Expected at least 100 reviewed products")
const cats = new Set(catalog.map((a) => a.category))
assert.ok(cats.size >= 10, "Missing category coverage")
const inventory = JSON.parse(read("api/v1/sponsorships.json"))
assert.equal(typeof inventory.checkoutEnabled, "boolean")
assert.ok(Array.isArray(inventory.published))
assert.ok(
  inventory.available &&
    Object.values(inventory.available).every((n) => Number.isSafeInteger(n) && n >= 0),
)
assert.ok(read("robots.txt").includes("Sitemap: " + origin + "/sitemap.xml"))
const expected = []
const launch = read("index.html").includes('content="index,follow"')
if (Object.hasOwn(process.env, "PUBLIC_LAUNCH"))
  assert.equal(launch, process.env.PUBLIC_LAUNCH === "true", "Build did not apply PUBLIC_LAUNCH")
let links = 0
let externalLinks = 0
function checkExternalLinks(page, path) {
  for (const [, tag, body] of page.matchAll(/(<a\s[^>]*>)([\s\S]*?)<\/a>/g)) {
    const href = tag.match(/\shref="([^"]+)"/)?.[1]
    if (!href) continue
    const url = new URL(href, origin)
    const external = url.origin !== origin && ["http:", "https:"].includes(url.protocol)
    const message = path + " → " + href + " (use Link.astro for external links)"
    const arrows = body.match(/\blucide-arrow-up-right\b|↗/g) || []
    assert.deepEqual(arrows, external ? ["lucide-arrow-up-right"] : [], message)
    if (!external) continue
    const rel = tag.match(/\srel="([^"]+)"/)?.[1] || ""
    assert.match(tag, / aria-describedby="[^"]*\bnew-tab-hint\b/, message)
    assert.ok(tag.includes(' target="_blank"'), message)
    assert.ok(rel.split(/\s+/).includes("noopener"), message)
    externalLinks++
  }
}
for (const file of files) {
  const path = "/" + file.replaceAll("\\", "/").slice(0, -10)
  const page = read(file)
  const canonical = origin + path
  assert.ok(page.includes('rel="canonical" href="' + canonical + '"'), "Canonical mismatch " + path)
  assert.ok(
    page.includes('property="og:url" content="' + canonical + '"'),
    "Sharing URL mismatch " + path,
  )
  const personal = ["/saved/", "/compare/", "/sponsor/book/", "/sponsor/return/"].includes(path)
  const meta = launch && !personal ? "index,follow" : "noindex,follow"
  assert.ok(page.includes('name="robots" content="' + meta + '"'), "Robots mismatch " + path)
  if (!personal) expected.push(canonical)
  assert.ok(page.match(/<h1[ >]/g)?.length === 1, "Missing or repeated page title " + path)
  assert.equal(
    [...page.matchAll(/<title>[^<]+<\/title>/g)].length,
    1,
    "Missing or repeated title " + path,
  )
  assert.equal(
    [...page.matchAll(/<meta name="description" content="[^"]+"/g)].length,
    1,
    "Missing or repeated description " + path,
  )
  assert.equal([...page.matchAll(/rel="canonical"/g)].length, 1, "Duplicate canonical " + path)
  const json = JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)[1])
  if (/^\/(api|category|collections)\//.test(path)) {
    assert.equal(json["@type"], "BreadcrumbList")
    assert.equal(json.itemListElement.at(-1).item, canonical)
  }
  checkExternalLinks(page, path)
  for (const m of page.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    const target = new URL(m[1], origin)
    if (m[0].startsWith('href="//') && target.origin !== origin) continue
    assert.equal(target.origin, origin)
    assert.ok(
      existsSync(join(root, target.pathname, target.pathname.endsWith("/") ? "index.html" : "")),
      path + " → " + target.pathname,
    )
    links++
  }
}
assert.deepEqual(urls.sort(), expected.sort(), "Missing, extra or duplicate sitemap entries")
const notFound = read("404.html")
assert.ok(notFound.includes('content="noindex,follow"'))
checkExternalLinks(notFound, "/404.html")
for (const a of catalog) {
  const url = "/api/" + a.slug + "/"
  assert.ok(urls.includes(origin + url))
  assert.ok(read("category/" + a.category + "/index.html").includes('href="' + url + '"'))
  const detail = read(url + "index.html")
  assert.ok(detail.includes("data/apis/" + a.slug + ".json"))
  const badge = origin + "/badges/listed.svg"
  assert.ok(detail.includes(`[![Listed on FreeAPIList](${badge})](${origin + url})`), url)
  assert.ok(
    detail.includes(`&lt;a href=&quot;${origin + url}&quot;&gt;&lt;img src=&quot;${badge}&quot;`),
    url,
  )
}
writeIndexNow(root, launch, process.env)
console.log(
  catalog.length +
    " products / " +
    cats.size +
    " categories / " +
    urls.length +
    " sitemap URLs / " +
    links +
    " internal link checks / " +
    externalLinks +
    " external link checks / " +
    (launch ? "launch" : "preview"),
)
