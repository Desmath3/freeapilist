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

const SUPPORTED_PROTOCOLS = ["2025-03-26", "2024-11-05"]

export const MCP_TOOLS = [
  {
    name: "search_free_apis",
    description:
      "Search and filter 1,600+ reviewed free and public APIs on FreeAPIList by keyword, endpoint, category, keyless access, commercial policy, or rate limit.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Keywords, provider name, or HTTP endpoint fragment (e.g. 'forecast' or 'GET /v1').",
        },
        category: {
          type: "string",
          description: "Optional category slug (e.g. 'weather', 'ai', 'finance', 'geolocation').",
        },
        no_key: {
          type: "boolean",
          description:
            "Set true to include only APIs that require no API key (auth 'none' or 'header').",
        },
        commercial: {
          type: "string",
          enum: ["allowed", "restricted", "unknown"],
          description: "Filter by commercial use policy.",
        },
        min_limit: {
          type: "integer",
          minimum: 1,
          description: "Minimum documented request count in the specified time period.",
        },
        period: {
          type: "string",
          description:
            "Quota time window matching min_limit (default 'day'; e.g. 'minute', 'hour', 'day', 'month').",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum listings to return (default 10, max 50).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_free_api",
    description:
      "Get complete reviewed metadata for a single free API by slug, including rate limits, authentication, commercial terms, official docs link, and endpoints.",
    inputSchema: {
      type: "object",
      properties: {
        slug: {
          type: "string",
          description: "Listing slug (e.g. 'open-meteo', 'github-rest', 'frankfurter').",
        },
      },
      required: ["slug"],
      additionalProperties: false,
    },
  },
  {
    name: "list_api_categories",
    description:
      "List all 41 FreeAPIList categories with total API counts, no-key counts, and commercial-allowed counts.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "build_listing_submission_url",
    description:
      "Return direct links to submit or update a free API on FreeAPIList (interactive JSON PR builder, GitHub new-file PR link, and issue template).",
    inputSchema: {
      type: "object",
      properties: {
        slug: {
          type: "string",
          description: "Optional proposed slug (e.g. 'my-weather-api').",
        },
      },
      additionalProperties: false,
    },
  },
]

function textResult(payload, isError = false) {
  return {
    content: [
      {
        type: "text",
        text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  }
}

export async function handleMcpRequest(message, catalogOptions = {}) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    return {
      jsonrpc: "2.0",
      id: message?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    }
  }

  const hasId = Object.hasOwn(message, "id") && message.id !== undefined
  const { id, method, params } = message

  // Notifications never receive a response.
  if (!hasId) return null

  if (method === "initialize") {
    const requested = params?.protocolVersion
    const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
      ? requested
      : SUPPORTED_PROTOCOLS[1]
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: "freeapilist",
          version: PACKAGE_VERSION,
        },
        instructions: `Search and inspect verified free APIs from ${SITE_ORIGIN} (${REPO_URL}).`,
      },
    }
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} }
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } }
  }

  if (method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: [] } }
  }

  if (method === "prompts/list") {
    return { jsonrpc: "2.0", id, result: { prompts: [] } }
  }

  if (method === "tools/call") {
    const toolName = params?.name
    const args = params?.arguments || {}
    try {
      if (toolName === "build_listing_submission_url") {
        return {
          jsonrpc: "2.0",
          id,
          result: textResult(buildSubmissionLinks(args.slug || "")),
        }
      }

      const catalog = await loadCatalog(catalogOptions)

      if (toolName === "list_api_categories") {
        const categories = summarizeCategories(catalog)
        return {
          jsonrpc: "2.0",
          id,
          result: textResult({
            totalApis: catalog.length,
            totalCategories: categories.length,
            categories,
          }),
        }
      }

      if (toolName === "get_free_api") {
        const entry = getCatalogEntry(catalog, args.slug)
        if (!entry) {
          return {
            jsonrpc: "2.0",
            id,
            result: textResult(`No FreeAPIList entry found for slug "${args.slug || ""}".`, true),
          }
        }
        return {
          jsonrpc: "2.0",
          id,
          result: textResult({
            ...entry,
            quotaSummary: formatQuota(entry),
            listingUrl: listingUrl(entry.slug),
            editOnGitHub: `${REPO_URL}/edit/main/data/apis/${entry.slug}.json`,
          }),
        }
      }

      if (toolName === "search_free_apis") {
        const limit = Math.max(1, Math.min(Number(args.limit) || 10, 50))
        const { total, items } = searchCatalog(catalog, {
          query: args.query,
          category: args.category,
          noKey: args.no_key,
          commercial: args.commercial,
          min: args.min_limit,
          period: args.period || "day",
          limit,
        })
        return {
          jsonrpc: "2.0",
          id,
          result: textResult({
            totalMatches: total,
            returned: items.length,
            results: items.map((api) => ({
              slug: api.slug,
              name: api.name,
              provider: api.provider,
              category: api.category,
              auth: api.auth,
              commercial: api.commercial,
              quota: formatQuota(api),
              description: api.description,
              docs: api.docs,
              endpoints: api.endpoints,
              listingUrl: listingUrl(api.slug),
            })),
          }),
        }
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
      }
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id,
        result: textResult(error.message, true),
      }
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${String(method)}` },
  }
}

export function startMcpStdioServer(catalogOptions = {}, io = {}) {
  const input = io.stdin || process.stdin
  const output = io.stdout || process.stdout
  let buffer = Buffer.alloc(0)
  let useContentLength = false

  function writeMessage(payload) {
    const serialized = JSON.stringify(payload)
    if (useContentLength) {
      const byteLength = Buffer.byteLength(serialized, "utf8")
      output.write(`Content-Length: ${byteLength}\r\n\r\n${serialized}`)
    } else {
      output.write(`${serialized}\n`)
    }
  }

  async function dispatchRaw(rawText) {
    const trimmed = rawText.trim()
    if (!trimmed) return
    let parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      writeMessage({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      })
      return
    }
    const response = await handleMcpRequest(parsed, catalogOptions)
    if (response) writeMessage(response)
  }

  let queue = Promise.resolve()

  input.on("data", (chunk) => {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")
    buffer = Buffer.concat([buffer, incoming])

    while (buffer.length > 0) {
      const headerProbe = buffer.subarray(0, Math.min(buffer.length, 64)).toString("utf8")
      if (/^Content-Length:/i.test(headerProbe)) {
        useContentLength = true
        const sepIndex = buffer.indexOf("\r\n\r\n")
        if (sepIndex === -1) break
        const headerText = buffer.subarray(0, sepIndex).toString("utf8")
        const match = headerText.match(/Content-Length:\s*(\d+)/i)
        if (!match) {
          buffer = buffer.subarray(sepIndex + 4)
          continue
        }
        const length = Number(match[1])
        const bodyStart = sepIndex + 4
        if (buffer.length < bodyStart + length) break
        const bodyText = buffer.subarray(bodyStart, bodyStart + length).toString("utf8")
        buffer = buffer.subarray(bodyStart + length)
        queue = queue.then(() => dispatchRaw(bodyText))
      } else {
        const newlineIndex = buffer.indexOf(0x0a)
        if (newlineIndex === -1) break
        const line = buffer.subarray(0, newlineIndex).toString("utf8")
        buffer = buffer.subarray(newlineIndex + 1)
        queue = queue.then(() => dispatchRaw(line))
      }
    }
  })

  return { ready: () => queue }
}
