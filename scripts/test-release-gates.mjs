// Offline rehearsal. Every candidate is an in-memory overlay on a read-only preview build.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { checkRelease, readCatalog } from "./check-release.mjs"

const dist = process.env.RELEASE_DIST || "dist"
const load = (file) => readFileSync(join(dist, file), "utf8")
const catalog = "/api/v1/apis.json"
const detail = "/api/github-rest/"
const changes = ["data/apis/github-rest.json"]
const rules = load("_headers")
  .trim()
  .split(/\r?\n\s*\r?\n/)

// Simulate the static server's wildcard rules, including the real build's JSON headers.
function headersFor(path) {
  const headers = new Headers()
  for (const block of rules) {
    const [pattern, ...lines] = block.split(/\r?\n/)
    if (pattern.endsWith("*") ? !path.startsWith(pattern.slice(0, -1)) : path !== pattern) continue
    for (const line of lines) {
      const separator = line.indexOf(":")
      headers.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
    }
  }
  return headers
}

const baseline = {
  expected: readCatalog(),
  json: load(catalog),
  html: load(detail + "index.html"),
}
const listing = baseline.expected.find((row) => row.slug === "github-rest")
assert(listing && baseline.html.includes(listing.description), "Rebuild the preview first")
const description = listing.description + " Local release rehearsal."
const edit = (row) => (row.slug === listing.slug ? { ...row, description } : row)
const candidate = {
  expected: baseline.expected.map(edit),
  json: JSON.stringify(JSON.parse(baseline.json).map(edit)),
  html: baseline.html.replaceAll(listing.description, description),
}

async function verify(release) {
  return checkRelease(release.expected, changes, {
    wait: async () => {},
    fetcher: async (input) => {
      const { pathname } = new URL(input)
      const missing = pathname === "/_freeapilist_missing_page_/"
      let body
      if (pathname === catalog) body = release.json
      else if (pathname === detail) body = release.html
      else if (missing) body = load("404.html")
      else body = load(pathname.endsWith("/") ? pathname + "index.html" : pathname)
      return new Response(body, { status: missing ? 404 : 200, headers: headersFor(pathname) })
    },
  })
}

// This pointer models a gated deployment. It never controls Railway or a running server.
let active = baseline
async function promote(release) {
  await verify(release)
  active = release
}
const total = await verify(active)
const broken = { ...candidate, html: candidate.html.replace('rel="canonical"', 'rel="alternate"') }
await assert.rejects(promote(broken), { message: detail + " — Incorrect canonical URL" })
assert.equal(active, baseline)
await verify(active)
console.log("PASS Broken detail page rejected and the previous release remains healthy")

await promote(candidate)
assert(active.html.includes(description))
assert.notEqual(active.json, baseline.json)
await verify(active)
console.log("PASS Corrected candidate promoted and verified")

await promote(baseline)
assert.equal(active.html, baseline.html)
assert.equal(active.json, baseline.json)
await verify(active)
console.log("PASS Rollback restored the original page and catalog across", total, "local checks")
