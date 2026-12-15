// Only run after check-release.mjs has verified the matching public deployment.
import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { route, validKey } from "./indexnow-pages.mjs"

const origin = "https://freeapilist.dev"
const endpoint = "https://api.indexnow.org/indexnow"

class NotificationError extends Error {}
function expect(condition, message) {
  if (!condition) throw new NotificationError(message)
}

function validate(pages) {
  expect(
    pages &&
      pages["/categories/"] &&
      Object.entries(pages).every(
        ([path, hash]) =>
          route.test(path) && typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash),
      ),
    "Invalid IndexNow page inventory",
  )
}

export async function notify({ launch, key, revision, previous, fetcher = fetch }) {
  expect(launch === "true", "IndexNow requires a public release")
  expect(validKey(key), "Check INDEXNOW_KEY in Railway and GitHub Actions")
  validate(previous)
  const options = () => ({
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  })
  async function read(path, label) {
    const response = await fetcher(origin + path, options())
    expect(response.status === 200, label + " returned HTTP " + response.status)
    return response.text()
  }

  const manifest = JSON.parse(await read("/api/v1/indexnow.json", "Page inventory"))
  expect(revision && revision === manifest.revision, "Live inventory does not match main")
  const pages = manifest.pages
  validate(pages)
  const sitemap = await read("/sitemap.xml", "Sitemap")
  const urls = new Set()
  for (const [, url] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    expect(url.startsWith(origin + "/"), "Unexpected sitemap origin")
    const path = url.slice(origin.length)
    if (route.test(path)) urls.add(path)
  }
  expect(
    urls.size === Object.keys(pages).length && [...urls].every((path) => pages[path]),
    "IndexNow page inventory differs from the live sitemap",
  )
  const keyFile = "/" + key + ".txt"
  expect(
    (await read(keyFile, "IndexNow verification file")).trim() === key,
    "IndexNow verification file mismatch",
  )

  const paths = [...new Set([...urls, ...Object.keys(previous)])]
    .filter((path) => pages[path] !== previous[path])
    .sort()
  const statuses = []
  for (let i = 0; i < paths.length; i += 10000) {
    const urlList = paths.slice(i, i + 10000).map((path) => origin + path)
    const response = await fetcher(endpoint, {
      ...options(),
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: new URL(origin).host,
        key,
        keyLocation: origin + keyFile,
        urlList,
      }),
    })
    expect([200, 202].includes(response.status), "IndexNow returned HTTP " + response.status)
    statuses.push(response.status)
  }
  return { pages, paths, statuses }
}

function report(text) {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n")
}

if (import.meta.main) {
  try {
    const dir = process.env.RUNNER_TEMP
    const { pages, paths, statuses } = await notify({
      launch: process.env.PUBLIC_LAUNCH,
      key: process.env.INDEXNOW_KEY,
      revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      previous: JSON.parse(readFileSync(join(dir, "previous/pages.json"), "utf8")),
    })
    writeFileSync(join(dir, "pages.json"), JSON.stringify(pages))
    report(
      "IndexNow verified " +
        Object.keys(pages).length +
        " API and category URLs. " +
        (paths.length
          ? "Submitted " + paths.length + " (HTTP " + statuses.join(", ") + ")."
          : "No changes to submit."),
    )
    if (statuses.includes(202)) report("IndexNow accepted the request pending key validation.")
    for (const path of paths.slice(0, 20)) report("- " + origin + path)
  } catch (error) {
    // Network exceptions can include the verification URL. Never log raw responses or errors.
    report(
      error instanceof NotificationError
        ? error.message
        : "IndexNow request or state handling failed.",
    )
    report(
      "The release passed verification. Retry Verify Railway release on main after resolving IndexNow.",
    )
    process.exitCode = 1
  }
}
