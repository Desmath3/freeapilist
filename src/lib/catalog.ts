import { product, categories } from "./schema"
import { normalize } from "./directory"
import project from "./project.json"
export { categories }
export const repo = "https://github.com/" + project.repository
const preferred = [
  "open-meteo",
  "github-rest",
  "frankfurter",
  "weatherapi",
  "hacker-news",
  "proweblook-geoip",
]
const rank = (slug: string) =>
  preferred.includes(slug) ? preferred.indexOf(slug) : preferred.length
const seen = new Set<string>()
export const apis = Object.entries(
  import.meta.glob("../../data/apis/*.json", { eager: true, import: "default" }),
)
  .map(([path, data]) => {
    const result = product.safeParse(data)
    if (!result.success) throw new Error(path + " " + result.error.message)
    const api = result.data
    if (!path.endsWith("/" + api.slug + ".json")) throw new Error("Mismatched slug in " + path)
    const id = normalize(api.provider + " " + api.name)
    if (seen.has(id)) throw new Error("Duplicate product in " + path)
    seen.add(id)
    return api
  })
  .sort(
    (a, b) =>
      b.reviewed.localeCompare(a.reviewed) ||
      rank(a.slug) - rank(b.slug) ||
      a.name.localeCompare(b.name, "en"),
  )
export const categoryFor = (slug: string) => categories.find((c) => c.slug === slug)!
export function getApi(slug: string) {
  const found = apis.find((api) => api.slug === slug)
  if (!found) throw new Error("Missing collection item " + slug)
  return found
}
