import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildListingDraft,
  builderAuthValues,
  builderCommercialValues,
  builderPeriods,
  slugifyListingName,
} from "../src/lib/listing-builder.ts"
import { authLabels, categories, periods, product, useLabels } from "../src/lib/schema.ts"

const categorySet = new Set(categories.map((c) => c.slug))

test("builder enums stay in sync with the catalog schema", () => {
  assert.deepEqual(builderPeriods, periods)
  assert.deepEqual([...builderAuthValues].sort(), Object.keys(authLabels).sort())
  assert.deepEqual([...builderCommercialValues].sort(), Object.keys(useLabels).sort())
})

test("slugifyListingName normalizes accents and punctuation into kebab-case", () => {
  assert.equal(slugifyListingName("  PokéAPI v2! "), "pokeapi-v2")
  assert.equal(slugifyListingName("Open-Meteo Weather & Climate"), "open-meteo-weather-climate")
})

test("buildListingDraft outputs schema-valid JSON and pre-filled GitHub new-file URL", () => {
  const result = buildListingDraft(
    {
      name: "SunTracker Solar API",
      category: "science",
      description:
        "Calculate sunrise, sunset, solar azimuth and golden hour times for any location.",
      summary: "Solar angles and daylight windows.",
      auth: "none",
      commercial: "allowed",
      quotaLimit: "5000",
      quotaPeriod: "day",
      terms: "No API key required. Free up to 5,000 requests per day per IP.",
      docs: "https://suntracker.org/docs",
      endpoints: "get /v1/solar\nGET /v1/twilight\nGET /v1/solar",
      tags: "solar, sunrise, Astronomy, solar",
    },
    {
      categories: categorySet,
      reviewed: "2026-12-20",
    },
  )

  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.filename, "data/apis/suntracker-solar-api.json")
  assert.equal(result.data.provider, "SunTracker Solar API")
  assert.equal(result.data.source, "https://suntracker.org/docs")
  assert.deepEqual(result.data.endpoints, ["GET /v1/solar", "GET /v1/twilight"])
  assert.deepEqual(result.data.tags, ["solar", "sunrise", "Astronomy"])

  const parsed = product.parse(JSON.parse(result.json))
  assert.equal(parsed.slug, "suntracker-solar-api")
  assert.deepEqual(parsed.quota, { limit: 5000, period: "day" })

  const gh = new URL(result.githubUrl)
  assert.equal(gh.origin + gh.pathname, "https://github.com/freeapilist/freeapilist/new/main")
  assert.equal(gh.searchParams.get("filename"), "data/apis/suntracker-solar-api.json")
  assert.deepEqual(JSON.parse(gh.searchParams.get("value")!), parsed)
})

test("buildListingDraft rejects credentials, tracking URLs, query endpoints and missing tags", () => {
  const result = buildListingDraft(
    {
      name: "Leaky API",
      slug: "Bad_Slug",
      category: "not-a-category",
      description: "Pass api_key=secret123456 in requests.",
      auth: "key",
      commercial: "allowed",
      quotaLimit: "0",
      quotaPeriod: "day",
      terms: "Free plan.",
      docs: "https://example.com/docs?utm_source=github",
      source: "http://insecure.org/pricing",
      endpoints: "GET /v1/items?limit=10",
      tags: "onlyone",
    },
    { categories: categorySet, reviewed: "2026-12-20" },
  )

  assert.equal(result.ok, false)
  if (result.ok) return
  const fields = new Set(result.errors.map((e) => e.field))
  for (const expected of [
    "slug",
    "category",
    "description",
    "quotaLimit",
    "docs",
    "source",
    "endpoints",
    "tags",
  ] as const) {
    assert.ok(fields.has(expected), `Expected validation error for ${expected}`)
  }
})
