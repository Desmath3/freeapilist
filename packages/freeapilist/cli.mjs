#!/usr/bin/env node
import { realpathSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import {
  PACKAGE_VERSION,
  REPO_URL,
  SITE_ORIGIN,
  buildSubmissionLinks,
  formatQuota,
  getCatalogEntry,
  listingUrl,
  loadCatalog,
  searchCatalog,
  summarizeCategories,
} from "./lib.mjs"
import { startMcpStdioServer } from "./mcp.mjs"

const HELP_TEXT = `freeapilist v${PACKAGE_VERSION} — Search 1,600+ verified free APIs (${SITE_ORIGIN})

Usage:
  freeapilist search [query] [options]
  freeapilist show <slug> [--json]
  freeapilist categories [--json]
  freeapilist submit [slug] [--json]
  freeapilist mcp

Options:
  -c, --category <slug>     Filter by category slug (e.g. weather, ai, finance)
  -k, --no-key              Only APIs requiring no API key (auth: none or header)
      --auth <mode>         Filter by auth (none, key, oauth, header, account)
      --commercial <mode>   Filter by commercial policy (allowed, restricted, unknown)
      --min <count>         Minimum requests in the selected --period
      --period <window>     Time window for --min (default: day)
  -n, --limit <count>       Max results to show (default: 10, max: 100)
      --catalog-url <url>   Override catalog JSON endpoint
      --no-cache            Bypass local 1-hour catalog cache
      --json                Print machine-readable JSON
  -v, --version             Print CLI version
  -h, --help                Show this help

Star or contribute on GitHub: ${REPO_URL}
`

export async function runCli(argv, deps = {}) {
  const stdout = deps.stdout || ((line) => console.log(line))
  const stderr = deps.stderr || ((line) => console.error(line))

  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        category: { type: "string", short: "c" },
        "no-key": { type: "boolean", short: "k" },
        auth: { type: "string" },
        commercial: { type: "string" },
        min: { type: "string" },
        period: { type: "string" },
        limit: { type: "string", short: "n" },
        "catalog-url": { type: "string" },
        "no-cache": { type: "boolean" },
        json: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    })
  } catch (error) {
    stderr(error.message)
    stderr("Run `freeapilist --help` for usage.")
    return 1
  }

  const { values, positionals } = parsed
  if (values.version) {
    stdout(PACKAGE_VERSION)
    return 0
  }

  const command = positionals[0] || (values.help ? "help" : "")
  if (!command || command === "help" || values.help) {
    stdout(HELP_TEXT.trimEnd())
    return 0
  }

  const catalogOptions = {
    ...deps.catalogOptions,
    ...(values["catalog-url"] ? { catalogUrl: values["catalog-url"] } : {}),
    ...(values["no-cache"] ? { noCache: true } : {}),
  }

  if (command === "mcp") {
    startMcpStdioServer(catalogOptions, deps.io)
    return 0
  }

  if (command === "submit") {
    const links = buildSubmissionLinks(positionals[1] || "")
    if (values.json) {
      stdout(JSON.stringify(links, null, 2))
    } else {
      stdout(`Interactive 60s JSON PR builder: ${links.interactiveBuilderUrl}`)
      stdout(`Open new JSON file on GitHub:    ${links.githubNewFileUrl}`)
      stdout(`Suggest via GitHub issue:        ${links.issueSuggestionUrl}`)
    }
    return 0
  }

  let catalog
  try {
    catalog = await loadCatalog(catalogOptions)
  } catch (error) {
    stderr(error.message)
    return 1
  }

  if (command === "categories") {
    const rows = summarizeCategories(catalog)
    if (values.json) {
      stdout(JSON.stringify(rows, null, 2))
      return 0
    }
    stdout(`FreeAPIList — ${catalog.length} verified APIs across ${rows.length} categories:\n`)
    for (const row of rows) {
      stdout(
        `  ${row.category.padEnd(24)} ${String(row.total).padStart(4)} APIs  (${row.noKey} no-key · ${row.commercialAllowed} commercial)`,
      )
    }
    stdout(`\nBrowse all categories: ${SITE_ORIGIN}/categories/`)
    return 0
  }

  if (command === "show") {
    const slug = positionals[1]
    if (!slug) {
      stderr("Usage: freeapilist show <slug>")
      return 1
    }
    const api = getCatalogEntry(catalog, slug)
    if (!api) {
      stderr(`No API found with slug "${slug}". Try \`freeapilist search ${slug}\`.`)
      return 1
    }
    if (values.json) {
      stdout(JSON.stringify({ ...api, listingUrl: listingUrl(api.slug) }, null, 2))
      return 0
    }
    stdout(`${api.name} (${api.slug}) — ${api.category}`)
    stdout(`Provider:    ${api.provider}`)
    stdout(
      `Access:      auth=${api.auth} · quota=${formatQuota(api)} · commercial=${api.commercial}`,
    )
    stdout(`Description: ${api.description}`)
    stdout(`Terms:       ${api.terms}`)
    stdout(`Docs:        ${api.docs}`)
    stdout(`Source:      ${api.source}`)
    stdout(`Listing:     ${listingUrl(api.slug)}`)
    stdout(`Endpoints:`)
    for (const ep of api.endpoints || []) stdout(`  - ${ep}`)
    return 0
  }

  const isSearch = command === "search"
  const query = isSearch ? positionals.slice(1).join(" ") : positionals.join(" ")
  const { total, items } = searchCatalog(catalog, {
    query,
    category: values.category,
    noKey: values["no-key"],
    auth: values.auth,
    commercial: values.commercial,
    min: values.min ? Number(values.min) : 0,
    period: values.period || "day",
    limit: values.limit ? Number(values.limit) : 10,
  })

  if (values.json) {
    stdout(JSON.stringify({ total, items }, null, 2))
    return 0
  }

  if (!items.length) {
    stdout("No matching free APIs found. Try broadening your query or removing filters.")
    return 0
  }

  stdout(`Showing ${items.length} of ${total} matching free APIs:\n`)
  for (const api of items) {
    stdout(`• ${api.name} [${api.slug}] (${api.category})`)
    stdout(`  auth: ${api.auth} · quota: ${formatQuota(api)} · commercial: ${api.commercial}`)
    stdout(`  ${api.description}`)
    stdout(`  docs: ${api.docs} · details: ${listingUrl(api.slug)}\n`)
  }
  stdout(`Star or add an API on GitHub: ${REPO_URL}`)
  return 0
}

function isDirectExecution() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exitCode = code
  })
}
