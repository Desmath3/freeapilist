import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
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
