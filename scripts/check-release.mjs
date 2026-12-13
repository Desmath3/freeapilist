// Runs from a trusted checkout of main. Never use the event's target URL.
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"

const canonical = "https://freeapilist.dev"
const preview = "https://freeapilist-production.up.railway.app"
const catalogPath = "/api/v1/apis.json"
const personal = new Set(["/saved/", "/compare/"])
const sample = ["/", "/api/open-meteo/", "/category/weather/"]
const missing = "/_freeapilist_missing_page_/"
const listing = /^data\/apis\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/

class ReleaseError extends Error {}
function expect(condition, message) {
  if (!condition) throw new ReleaseError(message)
}

// Mirror only the fields transformed by product.parse in src/lib/schema.ts.
// CI has already validated the schema. URL strings are deliberately left intact.
export function readCatalog() {
  const rows = []
  for (const file of readdirSync("data/apis")) {
    if (!file.endsWith(".json")) continue
    const path = "data/apis/" + file
    const row = JSON.parse(readFileSync(path, "utf8"))
    expect(row.slug && listing.exec(path)?.[1] === row.slug, "Invalid listing filename")
    for (const key of ["name", "provider", "description", "summary", "allowance", "terms"]) {
      if (key in row) row[key] = row[key].trim()
    }
    for (const key of ["tags", "endpoints"]) row[key] = row[key].map((s) => s.trim())
    rows.push(row)
  }
  expect(rows.length > 0, "Empty checkout catalog")
  return rows
}

function changedFiles() {
  // A rename must exercise both the old and new URL. Require a two-commit checkout.
  return execFileSync(
    "git",
    ["diff", "--no-renames", "--name-only", "-z", "HEAD^", "HEAD", "--", "data/apis/"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000 },
  )
    .split("\0")
    .filter(Boolean)
}

function checkMap(xml, apis) {
  const locations = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1])
  const urls = new Set(locations)
  expect(
    xml.trimEnd().endsWith("</urlset>") &&
      /<urlset\b/.test(xml) &&
      urls.size === locations.length &&
      locations.every((url) => url.startsWith(canonical + "/")) &&
      sample.every((path) => urls.has(canonical + path)) &&
      [...personal].every((path) => !urls.has(canonical + path)) &&
      isDeepStrictEqual(
        new Set(locations.filter((url) => url.startsWith(canonical + "/api/"))),
        new Set([...apis.keys()].map((slug) => canonical + "/api/" + slug + "/")),
      ),
    "Sitemap does not match the canonical catalog",
  )
}

function checkRobots(body) {
  const lines = body.split(/\r?\n/).map((s) => s.trim())
  expect(
    lines.includes("User-agent: *") &&
      lines.includes("Allow: /") &&
      !lines.some((line) => /^disallow:\s*\//i.test(line)) &&
      isDeepStrictEqual(
        lines.filter((line) => /^sitemap:/i.test(line)),
        ["Sitemap: " + canonical + "/sitemap.xml"],
      ),
    "Unexpected robots rules",
  )
}

// Read just the HTML head. Browsing pages can contain thousands of rendered cards.
async function read(response, html) {
  const decoder = new TextDecoder()
  const limit = html ? 256 * 1024 : 8 * 1024 * 1024
  let text = ""
  let size = 0
  for await (const chunk of response.body) {
    text += decoder.decode(chunk.subarray(0, limit - size), { stream: true })
    if (html && text.includes("</head>")) return text.split("</head>", 1)[0]
    size += chunk.length
    expect(size <= limit, "Response too large")
  }
  expect(!html, "Missing HTML head")
  return text + decoder.decode()
}

async function verify(response, path, status, indexed, apis) {
  expect(response.status === status, "Expected HTTP " + status)
  const robots = (response.headers.get("x-robots-tag") || "").toLowerCase()
  if (path === catalogPath) {
    expect(/\bnoindex\b/.test(robots), "Missing X-Robots-Tag noindex")
    const live = JSON.parse(await read(response, false))
    expect(
      Array.isArray(live) &&
        live.length === apis.size &&
        isDeepStrictEqual(new Map(live.map((row) => [row?.slug, row])), apis),
      "Published catalog differs from HEAD",
    )
    return
  }
  if (path === "/sitemap.xml") return checkMap(await read(response, false), apis)
  if (path === "/robots.txt") return checkRobots(await read(response, false))
  if (path === "/") {
    expect(
      response.headers.get("x-content-type-options")?.toLowerCase() === "nosniff",
      "Missing X-Content-Type-Options nosniff",
    )
  }
  const head = await read(response, true)
  const meta = [...head.matchAll(/<meta name="robots" content="([^"]+)"/g)]
  const visible = status === 200 && indexed && !personal.has(path)
  const expected = visible ? "index,follow" : "noindex,follow"
  expect(
    meta.length === 1 && meta[0][1] === expected && !(visible && /\bnoindex\b/.test(robots)),
    "Expected robots " + expected,
  )
  if (status === 200) {
    const links = [...head.matchAll(/<link rel="canonical" href="([^"]+)"/g)]
    expect(links.length === 1 && links[0][1] === canonical + path, "Incorrect canonical URL")
  }
}

export async function checkRelease(
  rows,
  changes,
  {
    indexed = false,
    fetcher = fetch,
    wait = (ms, signal) => sleep(ms, undefined, { signal }),
  } = {},
) {
  const origin = indexed ? canonical : preview
  const apis = new Map(rows.map((row) => [row.slug, row]))
  const paths = new Map(
    [catalogPath, "/sitemap.xml", "/robots.txt", ...sample, ...personal].map((path) => [path, 200]),
  )
  paths.set(missing, 404)
  for (const file of changes) {
    if (!file.endsWith(".json")) continue
    const slug = listing.exec(file)?.[1]
    expect(slug, "Invalid changed listing filename")
    paths.set("/api/" + slug + "/", apis.has(slug) ? 200 : 404)
  }
  const deadline = AbortSignal.timeout(240000)
  const delays = [0, 5000, 15000]
  for (const [path, status] of paths) {
    for (const delay of delays) {
      if (delay) await wait(delay, deadline)
      let response
      try {
        response = await fetcher(origin + path, {
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.any([deadline, AbortSignal.timeout(10000)]),
        })
        await verify(response, path, status, indexed, apis)
        break
      } catch (error) {
        await response?.body?.cancel().catch(() => {})
        if (delay === delays.at(-1) || deadline.aborted) {
          const reason = error instanceof ReleaseError ? error.message : "Request or parsing failed"
          throw new ReleaseError(path + " — " + reason)
        }
      }
    }
  }
  return paths.size
}

if (import.meta.main) {
  try {
    const indexed = process.env.PUBLIC_LAUNCH === "true"
    const total = await checkRelease(readCatalog(), changedFiles(), { indexed })
    console.log("Verified", total, "release routes on", indexed ? canonical : preview)
  } catch (error) {
    console.error(
      "Release verification failed",
      error instanceof ReleaseError
        ? error.message
        : "Check the release timeout, catalog and two-commit checkout",
    )
    process.exitCode = 1
  }
}
