import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import { notify } from "../scripts/indexnow.mjs"

const origin = "https://freeapilist.dev"
const revision = "c".repeat(40)
const key = randomBytes(16).toString("hex")
const hash = "a".repeat(64)
const updated = "b".repeat(64)
const previous = { "/categories/": hash, "/api/rain/": hash, "/category/weather/": hash }

function fixture(pages: Record<string, string>, status = 200) {
  const sent: { key: string; keyLocation: string; host: string; urlList: string[] }[] = []
  const files = new Map([
    ["/api/v1/indexnow.json", JSON.stringify({ revision, pages })],
    [
      "/sitemap.xml",
      ["/", "/submit/", ...Object.keys(pages)].map((p) => "<loc>" + origin + p + "</loc>").join(""),
    ],
    ["/" + key + ".txt", key],
  ])
  const fetcher: typeof fetch = async (input, options = {}) => {
    const url = String(input)
    assert.equal(options.redirect, "error")
    assert.equal(options.credentials, "omit")
    if (options.method === "POST") {
      assert.equal(url, "https://api.indexnow.org/indexnow")
      assert.match(new Headers(options.headers).get("content-type")!, /^application\/json/)
      sent.push(JSON.parse(String(options.body)))
      return new Response("", { status })
    }
    assert.equal(new URL(url).origin, origin)
    const file = files.get(new URL(url).pathname)
    assert.ok(file)
    return new Response(file)
  }
  return { files, sent, options: { launch: "true", revision, key, previous, fetcher } }
}

test("IndexNow receives only added, edited and removed canonical URLs in one batch", async () => {
  const next = { "/categories/": hash, "/api/wind/": updated, "/category/weather/": updated }
  for (const status of [200, 202]) {
    const { sent, options } = fixture(next, status)
    const result = await notify(options)
    assert.deepEqual(result.pages, next)
    assert.deepEqual(result.statuses, [status])
    assert.deepEqual(sent, [
      {
        key,
        host: "freeapilist.dev",
        keyLocation: origin + "/" + key + ".txt",
        urlList: ["/api/rain/", "/api/wind/", "/category/weather/"].map((p) => origin + p),
      },
    ])
    await notify({ ...options, previous: result.pages })
    assert.equal(sent.length, 1)
  }
})

test("preview releases and invalid keys cannot initiate a request", async () => {
  const { options } = fixture(previous)
  let calls = 0
  for (const invalid of [{ launch: "false" }, { key: "../other-key" }, { key: undefined }]) {
    await assert.rejects(
      notify({
        ...options,
        ...invalid,
        fetcher: async () => {
          calls++
          throw Error()
        },
      }),
      /public release|INDEXNOW_KEY/,
    )
  }
  assert.equal(calls, 0)
})

test("rejects offsite, private, malformed, stale or incomplete inventories before notifying", async () => {
  for (const path of [
    "/compare/",
    "/api/../",
    "//other.com/",
    "/category/test/?q=rain",
    "/api/v1/apis.json",
  ]) {
    const { options, sent } = fixture({ ...previous, [path]: hash })
    await assert.rejects(notify(options), /inventory/)
    await assert.rejects(
      notify({ ...options, previous: { ...previous, [path]: hash } }),
      /inventory/,
    )
    assert.equal(sent.length, 0)
  }
  const { files, options, sent } = fixture({ ...previous, "/api/rain/": updated })
  await assert.rejects(notify({ ...options, revision: "different" }), /does not match/)
  files.set("/" + key + ".txt", "wrong")
  await assert.rejects(notify(options), /verification file mismatch/)
  files.set("/sitemap.xml", "<loc>" + origin + "/categories/</loc>")
  await assert.rejects(notify(options), /sitemap/)
  files.set("/sitemap.xml", "<loc>https://example.org/api/rain/</loc>")
  await assert.rejects(notify(options), /origin/)
  assert.equal(sent.length, 0)
})

test("failed submissions do not advance the last known pages or retry in a loop", async () => {
  for (const status of [400, 403, 422, 429, 500]) {
    const { options, sent } = fixture({ ...previous, "/api/rain/": updated }, status)
    await assert.rejects(notify(options), { message: "IndexNow returned HTTP " + status })
    assert.equal(sent.length, 1)
    assert.equal(previous["/api/rain/"], hash)
  }
})

test("larger updates obey the per-request URL limit", async () => {
  const next: Record<string, string> = { ...previous }
  for (let i = 0; i < 10001; i++) next["/api/a-" + i + "/"] = hash
  const { options, sent } = fixture(next)
  await notify(options)
  assert.deepEqual(
    sent.map((s) => s.urlList.length),
    [10000, 1],
  )
})
