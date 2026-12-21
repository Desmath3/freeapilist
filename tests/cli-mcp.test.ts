import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { runCli } from "../packages/freeapilist/cli.mjs"
import { loadCatalog, searchCatalog, summarizeCategories } from "../packages/freeapilist/lib.mjs"
import { handleMcpRequest } from "../packages/freeapilist/mcp.mjs"

const sampleCatalog = [
  {
    slug: "open-meteo",
    name: "Open-Meteo",
    provider: "Open-Meteo",
    category: "weather",
    description: "Get hourly forecasts for temperature, rain, wind and sunlight worldwide.",
    auth: "none",
    commercial: "restricted",
    quota: { limit: 10000, period: "day" },
    terms: "Free for noncommercial use with attribution.",
    docs: "https://open-meteo.com/en/docs",
    source: "https://open-meteo.com/en/pricing",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/forecast"],
    tags: ["forecast", "weather"],
  },
  {
    slug: "frankfurter",
    name: "Frankfurter",
    provider: "Frankfurter",
    category: "finance",
    description: "Track reference foreign exchange rates published by the European Central Bank.",
    auth: "none",
    commercial: "allowed",
    quota: null,
    allowance: "Free public access",
    terms: "No API key or rate cap published.",
    docs: "https://frankfurter.dev/",
    source: "https://frankfurter.dev/",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/latest"],
    tags: ["currency", "exchange rates"],
  },
  {
    slug: "weatherapi",
    name: "WeatherAPI",
    provider: "WeatherAPI.com",
    category: "weather",
    description: "Fetch current weather, 3-day forecasts and astronomy data.",
    auth: "key",
    commercial: "allowed",
    quota: { limit: 1000000, period: "month" },
    terms: "Free plan allows 1,000,000 calls per month.",
    docs: "https://www.weatherapi.com/docs/",
    source: "https://www.weatherapi.com/pricing.aspx",
    reviewed: "2026-12-11",
    endpoints: ["GET /v1/current.json"],
    tags: ["forecast", "astronomy"],
  },
]

test("searchCatalog filters by query, category, keyless access, commercial policy and time window", () => {
  const keylessWeather = searchCatalog(sampleCatalog, {
    query: "forecast",
    category: "weather",
    noKey: true,
    min: 5000,
    period: "day",
  })
  assert.equal(keylessWeather.total, 1)
  assert.equal(keylessWeather.items[0].slug, "open-meteo")

  // Monthly quota must not match a daily min allowance check.
  const dailyMillion = searchCatalog(sampleCatalog, { min: 50000, period: "day" })
  assert.equal(dailyMillion.total, 0)

  const commercialKeyless = searchCatalog(sampleCatalog, {
    noKey: true,
    commercial: "allowed",
  })
  assert.equal(commercialKeyless.total, 1)
  assert.equal(commercialKeyless.items[0].slug, "frankfurter")

  const summary = summarizeCategories(sampleCatalog)
  assert.deepEqual(summary[0], {
    category: "weather",
    total: 2,
    noKey: 1,
    commercialAllowed: 1,
  })
})

test("loadCatalog caches responses and falls back to cached data during offline errors", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "freeapilist-test-"))
  let networkCalls = 0
  try {
    const first = await loadCatalog({
      cacheDir,
      fetcher: async () => {
        networkCalls += 1
        return new Response(JSON.stringify(sampleCatalog), { status: 200 })
      },
    })
    assert.equal(first.length, 3)
    assert.equal(networkCalls, 1)

    const cached = await loadCatalog({
      cacheDir,
      fetcher: async () => {
        networkCalls += 1
        throw new Error("should not be called while cache is fresh")
      },
    })
    assert.equal(cached.length, 3)
    assert.equal(networkCalls, 1)

    const offlineFallback = await loadCatalog({
      cacheDir,
      ttlMs: 0,
      fetcher: async () => {
        networkCalls += 1
        throw new Error("offline")
      },
    })
    assert.equal(offlineFallback.length, 3)
    assert.equal(networkCalls, 2)
  } finally {
    rmSync(cacheDir, { recursive: true, force: true })
  }
})

test("CLI supports search, show, categories and submit commands", async () => {
  const out: string[] = []
  const err: string[] = []
  const deps = {
    stdout: (line: string) => out.push(line),
    stderr: (line: string) => err.push(line),
    catalogOptions: { catalog: sampleCatalog },
  }

  assert.equal(await runCli(["search", "forecast", "--no-key", "--json"], deps), 0)
  const searchPayload = JSON.parse(out.pop()!)
  assert.equal(searchPayload.total, 1)
  assert.equal(searchPayload.items[0].slug, "open-meteo")

  assert.equal(await runCli(["show", "frankfurter"], deps), 0)
  assert.ok(out.some((line) => line.includes("Frankfurter (frankfurter)")))

  assert.equal(await runCli(["show", "missing-slug"], deps), 1)
  assert.ok(err.some((line) => line.includes("missing-slug")))

  out.length = 0
  assert.equal(await runCli(["categories", "--json"], deps), 0)
  assert.equal(JSON.parse(out[0]).length, 2)

  out.length = 0
  assert.equal(await runCli(["submit", "SunTracker", "--json"], deps), 0)
  const submitLinks = JSON.parse(out[0])
  assert.equal(submitLinks.interactiveBuilderUrl, "https://freeapilist.dev/submit/#builder")
  assert.match(submitLinks.githubNewFileUrl, /suntracker\.json/)
})

test("MCP handler and stdio server speak JSON-RPC 2.0", async () => {
  const opts = { catalog: sampleCatalog }

  const init = await handleMcpRequest(
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    opts,
  )
  assert.ok(init?.result && "serverInfo" in init.result)
  assert.equal(init.result.serverInfo?.name, "freeapilist")

  const notification = await handleMcpRequest(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    opts,
  )
  assert.equal(notification, null)

  const tools = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, opts)
  assert.ok(tools?.result && "tools" in tools.result)
  assert.equal(tools.result.tools?.length, 4)

  const call = await handleMcpRequest(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search_free_apis", arguments: { category: "finance", no_key: true } },
    },
    opts,
  )
  assert.ok(call?.result && "content" in call.result)
  const parsedCall = JSON.parse(call.result.content[0].text)
  assert.equal(parsedCall.totalMatches, 1)
  assert.equal(parsedCall.results[0].slug, "frankfurter")

  // Subprocess stdio smoke test reading from the local data/apis directory.
  const child = spawn(process.execPath, ["packages/freeapilist/cli.mjs", "mcp"], {
    stdio: ["pipe", "pipe", "pipe"],
  })
  const responseLine = await new Promise<string>((resolve, reject) => {
    let buf = ""
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk) => {
      buf += chunk
      const nl = buf.indexOf("\n")
      if (nl !== -1) resolve(buf.slice(0, nl))
    })
    child.on("error", reject)
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 99,
        method: "tools/call",
        params: { name: "build_listing_submission_url", arguments: { slug: "demo-api" } },
      }) + "\n",
    )
  })
  child.kill()
  const rpc = JSON.parse(responseLine)
  assert.equal(rpc.id, 99)
  assert.match(rpc.result.content[0].text, /demo-api\.json/)
})
