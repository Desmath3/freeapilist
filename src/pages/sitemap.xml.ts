import type { APIRoute } from "astro"
import { apis, categories } from "../lib/catalog"
import { collections } from "../lib/collections"

export const GET: APIRoute = ({ site }) => {
  const urls = [
    "/",
    "/categories/",
    "/collections/",
    "/whats-new/",
    "/submit/",
    "/sponsor/",
    ...categories.map((c) => "/category/" + c.slug + "/"),
    ...apis.map((a) => "/api/" + a.slug + "/"),
    ...collections.map((c) => "/collections/" + c.slug + "/"),
  ]
  const entries = urls.map((path) => "<url><loc>" + new URL(path, site).href + "</loc></url>")
  return new Response(
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      entries.join("\n") +
      "\n</urlset>\n",
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  )
}
