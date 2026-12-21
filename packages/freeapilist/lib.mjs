import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const DEFAULT_CATALOG_URL = "https://freeapilist.dev/api/v1/apis.json"
export const SITE_ORIGIN = "https://freeapilist.dev"
export const REPO_URL = "https://github.com/freeapilist/freeapilist"
export const PACKAGE_VERSION = "1.0.0"
const CACHE_TTL_MS = 60 * 60 * 1000

export function normalize(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

export function needsNoApiKey(auth) {
  return auth === "none" || auth === "header"
}

export function formatQuota(api) {
  if (api.quota && Number.isFinite(api.quota.limit) && api.quota.period) {
    return `${api.quota.limit.toLocaleString("en-US")} / ${api.quota.period}`
  }
  return api.allowance || "Free access"
}

export function listingUrl(slug) {
  return `${SITE_ORIGIN}/api/${slug}/`
}

function searchText(api) {
  return normalize(
    [
      api.slug,
      api.name,
      api.provider,
      api.category,
      api.summary || "",
      api.description,
      ...(api.endpoints || []),
      ...(api.tags || []),
    ].join(" "),
  )
}

function readLocalCatalogDir(dir) {
  if (!dir || !existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
  if (!files.length) return null
  return files.map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")))
}

export async function loadCatalog(options = {}) {
  if (Array.isArray(options.catalog)) return options.catalog

  if (options.localDir) {
    const local = readLocalCatalogDir(options.localDir)
    if (local) return local
  }

  const url = options.catalogUrl || process.env.FREEAPILIST_CATALOG_URL || DEFAULT_CATALOG_URL
  const cacheDir = options.cacheDir ?? join(tmpdir(), "freeapilist-cli")
  const cacheFile = join(cacheDir, "apis-v1.json")
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS
  const fetcher = options.fetcher || globalThis.fetch

  if (!options.noCache && existsSync(cacheFile)) {
    try {
      const age = Date.now() - statSync(cacheFile).mtimeMs
      if (ttlMs > 0 && age >= -5000 && age < ttlMs) {
        const parsed = JSON.parse(readFileSync(cacheFile, "utf8"))
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch {
      /* Ignore corrupted cache files and refetch. */
    }
  }

  try {
    const response = await fetcher(url, {
      headers: {
        accept: "application/json",
        "user-agent": `freeapilist-cli/${PACKAGE_VERSION}`,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data)) throw new Error("Catalog payload is not an array")
    if (!options.noCache) {
      try {
        mkdirSync(cacheDir, { recursive: true })
        writeFileSync(cacheFile, JSON.stringify(data), "utf8")
      } catch {
        /* Cache writes are best-effort in read-only environments. */
      }
    }
    return data
  } catch (error) {
    if (existsSync(cacheFile)) {
      try {
        const fallback = JSON.parse(readFileSync(cacheFile, "utf8"))
        if (Array.isArray(fallback) && fallback.length > 0) return fallback
      } catch {
        /* Fall through to error. */
      }
    }
    throw new Error(`Unable to fetch FreeAPIList catalog from ${url}: ${error.message}`, {
      cause: error,
    })
  }
}

export function searchCatalog(catalog, filters = {}) {
  const queryWords = normalize(filters.query || "")
    .split(" ")
    .filter(Boolean)
  const category = filters.category ? String(filters.category).trim().toLowerCase() : ""
  const auth = filters.auth ? String(filters.auth).trim().toLowerCase() : ""
  const noKey = Boolean(filters.noKey)
  const commercial = filters.commercial ? String(filters.commercial).trim().toLowerCase() : ""
  const minLimit = filters.min ? Number(filters.min) : 0
  const period = filters.period ? String(filters.period).trim().toLowerCase() : "day"
  const maxResults = Math.max(1, Math.min(Number(filters.limit) || 10, 100))

  const matches = []
  for (const api of catalog) {
    if (category && api.category !== category) continue
    if (noKey && !needsNoApiKey(api.auth)) continue
    if (auth && api.auth !== auth && !(auth === "none" && needsNoApiKey(api.auth))) continue
    if (commercial && api.commercial !== commercial) continue
    if (minLimit > 0) {
      if (!api.quota || api.quota.period !== period || api.quota.limit < minLimit) continue
    }
    if (queryWords.length > 0) {
      const haystack = searchText(api)
      if (!queryWords.every((w) => haystack.includes(w))) continue
    }
    matches.push(api)
  }

  return {
    total: matches.length,
    items: matches.slice(0, maxResults),
  }
}

export function getCatalogEntry(catalog, slug) {
  const target = String(slug || "")
    .trim()
    .toLowerCase()
  if (!target) return null
  return catalog.find((api) => api.slug === target) || null
}

export function summarizeCategories(catalog) {
  const map = new Map()
  for (const api of catalog) {
    const current = map.get(api.category) || {
      category: api.category,
      total: 0,
      noKey: 0,
      commercialAllowed: 0,
    }
    current.total += 1
    if (needsNoApiKey(api.auth)) current.noKey += 1
    if (api.commercial === "allowed") current.commercialAllowed += 1
    map.set(api.category, current)
  }
  return [...map.values()].sort(
    (a, b) => b.total - a.total || a.category.localeCompare(b.category, "en"),
  )
}

export function buildSubmissionLinks(slug = "") {
  const cleanSlug = normalize(slug).replace(/\s+/g, "-")
  return {
    interactiveBuilderUrl: `${SITE_ORIGIN}/submit/#builder`,
    issueSuggestionUrl: `${REPO_URL}/issues/new?template=new-api.yml`,
    githubNewFileUrl: cleanSlug
      ? `${REPO_URL}/new/main?filename=${encodeURIComponent(`data/apis/${cleanSlug}.json`)}`
      : `${REPO_URL}/new/main/data/apis`,
    repositoryUrl: REPO_URL,
  }
}
