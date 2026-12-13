import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { test } from "node:test"
import { apiMetadata, categoryMetadata } from "../src/lib/metadata.ts"
import { categories, product } from "../src/lib/schema.ts"

const rows = readdirSync("data/apis")
  .filter((file) => file.endsWith(".json"))
  .map((file) => product.parse(JSON.parse(readFileSync("data/apis/" + file, "utf8"))))

test("each listing and category has distinct search metadata", () => {
  const titles = new Set<string>()
  const descriptions = new Set<string>()
  const check = ({ title, description }: ReturnType<typeof apiMetadata>) => {
    assert.ok(!titles.has(title), "Repeated title " + title)
    assert.ok(!descriptions.has(description), "Repeated description for " + title)
    titles.add(title)
    descriptions.add(description)
  }
  for (const api of rows) {
    const meta = apiMetadata(api)
    assert.ok(meta.title.includes(api.name), api.slug)
    assert.ok(meta.description.startsWith(api.description), api.slug)
    check(meta)
  }
  for (const category of categories) {
    check(
      categoryMetadata(
        category,
        rows.filter((row) => row.category === category.slug),
      ),
    )
  }
})

test("API names stay intact and rate limits are only highlighted for known quotas", () => {
  for (const name of ["WeatherAPI", "GitHub REST API", "APIs.guru", "PokéAPI", "Example APIs"]) {
    const meta = apiMetadata({ ...rows[0], name, quota: null })
    assert.equal(meta.title, name + " – Free Access & Endpoints")
    assert.doesNotMatch(meta.description, /unlimited|rate limits/i)
  }
  const meta = apiMetadata({ ...rows[0], name: "Example", quota: { limit: 1, period: "hour" } })
  assert.equal(meta.title, "Example API – Free Access & Rate Limits")
})

test("API descriptions explain the access method even when optional text would be too long", () => {
  const description =
    "Search the archive for historical data on temperature, rainfall, snow and wind speed by location."
  const name = "Historical Weather Observations"
  for (const [auth, expected] of [
    ["none", "No API key"],
    ["header", "identifying header"],
    ["oauth", "OAuth"],
    ["account", "an account"],
    ["key", "an API key"],
  ] as const) {
    const meta = apiMetadata({ ...rows[0], description, name, auth })
    assert.ok(meta.description.includes(expected))
    assert.ok(meta.description.length <= 160)
    assert.ok(meta.description.endsWith("."))
  }
})

test("category counts match the no-key filter without promising keyless access everywhere", () => {
  const category = categories[0]
  const key = { ...rows[0], auth: "key" as const }
  const none = { ...rows[1], auth: "none" as const }
  const header = { ...rows[2], auth: "header" as const }
  const mixed = categoryMetadata(category, [key, none, header])
  assert.match(mixed.title, /^3 Free /)
  assert.match(mixed.description, /including 2 with no key required/)
  assert.match(categoryMetadata(category, [none, header]).description, /All 2 public APIs/)
  assert.doesNotMatch(categoryMetadata(category, [key, key]).description, /without|no API key/)
  assert.doesNotMatch(categoryMetadata(category, []).title, /^0 /)
})
