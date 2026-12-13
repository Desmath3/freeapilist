export function normalize(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}
export interface SearchRow {
  text: string
  auth: string
  commercial: string
  quota: { limit: number; period: string } | null
}
export interface Filters {
  q?: string
  auth?: string
  commercial?: boolean
  min?: number
  period?: string
}
export function needsNoApiKey(auth: string) {
  return auth === "none" || auth === "header"
}
export function matches(row: SearchRow, filter: Filters) {
  if (
    filter.auth &&
    filter.auth !== row.auth &&
    !(filter.auth === "none" && needsNoApiKey(row.auth))
  )
    return false
  if (filter.commercial && row.commercial !== "allowed") return false
  // A burst limit is not a promise of a sustained daily or monthly allowance.
  if (
    filter.min &&
    (!row.quota || row.quota.period !== filter.period || row.quota.limit < filter.min)
  )
    return false
  return normalize(filter.q || "")
    .split(" ")
    .every((word) => row.text.includes(word))
}
export function selection(raw: string | null, valid: string[], defaults: string[], limit: number) {
  try {
    const parsed: unknown = raw && JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const known = new Set(valid)
      return [
        ...new Set(parsed.filter((x): x is string => typeof x === "string" && known.has(x))),
      ].slice(0, limit)
    }
  } catch {
    /* Ignore damaged browser storage. */
  }
  return defaults.slice(0, limit)
}
export function toggle(items: string[], id: string, limit: number) {
  return items.includes(id)
    ? items.filter((x) => x !== id)
    : items.length < limit
      ? [...items, id]
      : items
}
export function categoryResults<
  T extends { slug: string; name: string; topic: string; keywords?: string },
>(categories: T[], q: string, pins: string[] | null) {
  const query = normalize(q)
  return categories.filter(
    (c) =>
      (!pins || pins.includes(c.slug)) &&
      normalize([c.name, c.topic, c.keywords].join(" ")).includes(query),
  )
}
