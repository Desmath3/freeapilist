import test from "node:test"
import assert from "node:assert/strict"
import { matches, normalize, toggle, selection, categoryResults } from "../src/lib/directory.ts"
const item = {
  text: normalize("GitHub REST GitHub, GET /repos/{owner}/{repo} Git hosts"),
  auth: "none",
  commercial: "unknown",
  quota: { limit: 60, period: "hour" },
}
test("matches providers, endpoints and mixed tokens", () => {
  assert.ok(matches(item, { q: "GET /repos/{owner}" }))
  assert.ok(matches(item, { q: "GitHub REST" }))
  assert.ok(matches(item, { q: "github-repo" }))
  assert.ok(!matches(item, { q: "gitlab" }))
})
test("allowances use the selected time window and exclude unknowns", () => {
  assert.ok(matches(item, { min: 60, period: "hour", auth: "none" }))
  assert.ok(!matches(item, { min: 61, period: "hour" }))
  assert.ok(!matches(item, { min: 1000, period: "day" }))
  assert.ok(!matches({ ...item, quota: null }, { min: 1, period: "day" }))
  assert.ok(!matches(item, { commercial: true }))
  assert.ok(!matches(item, { auth: "key" }))
})
test("saved preferences survive empty lists, stale items and malformed data", () => {
  assert.deepEqual(selection("[]", ["a"], ["a"], 6), [])
  assert.deepEqual(selection("oops", ["a"], ["a"], 6), ["a"])
  assert.deepEqual(selection('["a","b","a","c"]', ["a", "c"], [], 6), ["a", "c"])
  assert.deepEqual(toggle(["a"], "b", 1), ["a"])
  assert.deepEqual(toggle(["a"], "a", 1), [])
})
test("category search is independent of the six quick links", () => {
  const all = Array.from({ length: 750 }, (_, i) => ({
    name: "Topic " + i,
    slug: String(i),
    topic: "Data",
  }))
  assert.equal(categoryResults(all, "topic 729", null)[0].slug, "729")
  assert.equal(categoryResults(all, "", ["1", "5"]).length, 2)
  assert.equal(
    selection(
      JSON.stringify(all.map((c) => c.slug)),
      all.map((c) => c.slug),
      [],
      6,
    ).length,
    6,
  )
})
test("keyless APIs can still require headers, and short windows stay exact", () => {
  const headers = { ...item, auth: "header", quota: { limit: 600, period: "5 minutes" } }
  assert.ok(matches(headers, { auth: "none", min: 600, period: "5 minutes" }))
  assert.ok(!matches(headers, { auth: "none", min: 120, period: "minute" }))
  assert.ok(!matches({ ...item, auth: "key" }, { auth: "none" }))
})
