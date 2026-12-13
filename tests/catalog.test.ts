import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { matches } from "../src/lib/directory.ts"
import { product } from "../src/lib/schema.ts"

const api = JSON.parse(readFileSync("./data/apis/open-meteo.json", "utf8"))
test("only complete, dated listings with evidence can build", () => {
  assert.ok(product.safeParse(api).success)
  for (const change of [
    { reviewed: undefined },
    { reviewed: "3000-01-01" },
    { reviewed: "2026-02-30" },
    { source: "" },
    { source: "https://key@example.org" },
    { docs: "http://example.com/" },
    { docs: "https://example.org/?token=private" },
    { slug: "../../home" },
    { category: "invalid" },
    { quota: { limit: 0, period: "hour" } },
    { quota: { limit: 10, period: "lifetime" } },
    { endpoints: ["GET /example?api_key=secret"] },
    { endpoints: [] },
    { privateNotes: "draft" },
  ]) {
    assert.equal(product.safeParse({ ...api, ...change }).success, false, JSON.stringify(change))
  }
})

test("No key excludes listings that require account tokens", () => {
  for (const slug of ["discord", "sirv", "zube", "line-messaging"]) {
    const listing = product.parse(JSON.parse(readFileSync(`./data/apis/${slug}.json`, "utf8")))
    assert.equal(matches({ ...listing, text: slug }, { auth: "none" }), false, slug)
  }
})

test("evidence allows public documentation queries and rejects unsafe destinations and referral codes", () => {
  const valid = "https://docs.example.org/guide?lang=en&page=3#plans"
  assert.ok(product.safeParse({ ...api, docs: valid }).success)
  for (const url of [
    "https://localhost/",
    "https://example.local/",
    "https://internal/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://[::1]/",
    "https://docs.example.org:8443/",
    "https://docs.example.org/#access_token=demo",
    "https://docs.example.org/?%2561pi_key=demo",
    "https://docs.example.org/?X-Amz-Signature=demo",
    "https://docs.example.org/?utm_source=sample",
    "https://docs.example.org/?ref=sample",
    "https://docs.example.org/?affiliate_id=sample",
    "https://docs.example.org/?%61ff=sample",
    "https://docs.example.org/%0D%0A",
  ]) {
    for (const key of ["source", "docs"])
      assert.equal(product.safeParse({ ...api, [key]: url }).success, false, key + " " + url)
  }
})

test("reject embedded credentials and endpoint URLs, preserving descriptions of authentication", () => {
  for (const change of [
    { description: "Use api_key=demo" },
    { terms: "Authorization: Bearer example" },
    { tags: ["weather", "ghp_" + "a".repeat(35)] },
    { endpoints: ["GET //example.org/forecast"] },
    { endpoints: ["GET /records%3Fquery=test"] },
    { endpoints: ["GET /token/" + "a".repeat(24)] },
    { source: "https://example.org/docs/" + "sk-" + "b".repeat(28) },
  ])
    assert.equal(product.safeParse({ ...api, ...change }).success, false)
  assert.ok(product.safeParse({ ...api, terms: "Use a bearer token or an API key." }).success)
})

test("published listings remain valid and the promoted listing has a pinned destination", () => {
  const destinations = new Map<string, string>()
  for (const file of readdirSync("data/apis").filter((name) => name.endsWith(".json"))) {
    const row = JSON.parse(readFileSync("data/apis/" + file, "utf8"))
    assert.ok(product.safeParse(row).success, file)
    destinations.set(row.slug, row.docs)
  }
  const { placements } = JSON.parse(readFileSync("data/sponsors.json", "utf8"))
  for (const placement of placements) {
    assert.ok(destinations.has(placement.slug))
    assert.equal(placement.docs, destinations.get(placement.slug), placement.slug)
  }
})
