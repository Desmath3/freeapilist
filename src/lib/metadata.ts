import type { API, categories } from "./schema"
import { needsNoApiKey } from "./directory.ts"

const access = {
  none: "No API key needed for free access.",
  key: "Free access requires an API key.",
  header: "Send an identifying header for free access.",
  oauth: "Free access uses OAuth.",
  account: "Free access requires an account.",
}

export function apiMetadata(api: API) {
  // Keep names like GitHub REST API, WeatherAPI and APIs.guru intact.
  const name = /apis?\b/i.test(api.name) ? api.name : api.name + " API"
  const detail = api.quota ? "Rate Limits" : "Endpoints"
  const fullTitle = `${name} – Free Access & ${detail}`
  // Leave room for the site name without cutting a product name mid-word.
  const compactTitle = name.length <= 34 ? `${name} – Free Access` : `Free ${name}`
  const title = fullTitle.length <= 48 ? fullTitle : compactTitle
  const purpose = /[.!?]$/.test(api.description) ? api.description : api.description + "."
  const summary = `${purpose} ${access[api.auth]}`
  const expanded = `${summary} See ${name} ${detail.toLowerCase()}.`
  return { title, description: expanded.length <= 160 ? expanded : summary }
}

export function categoryMetadata(category: (typeof categories)[number], items: API[]) {
  const count = items.length
  const title = "Free " + category.searchTitle
  if (count < 2) return { title, description: category.summary }

  const keyless = items.filter((api) => needsNoApiKey(api.auth)).length
  const total = count.toLocaleString("en-US")
  let availability = `Check how to access ${total} public APIs for free.`
  if (keyless === count) {
    availability = `All ${total} public APIs offer free access without an API key.`
  } else if (keyless > 0) {
    const withoutKey = keyless.toLocaleString("en-US")
    availability = `Browse ${total} free public APIs, including ${withoutKey} with no key required.`
  }
  return { title: total + " " + title, description: `${category.summary} ${availability}` }
}
