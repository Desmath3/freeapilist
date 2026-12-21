# `freeapilist` — CLI & MCP Server

Search, filter, and inspect **1,600+ reviewed free and public APIs** from [FreeAPIList](https://freeapilist.dev/) right from your terminal or inside AI coding assistants (**Claude Code**, **Cursor**, **Windsurf**, **VS Code**, **Antigravity**) over the Model Context Protocol (`stdio`).

Zero third-party dependencies. Powered by the read-only static catalog at [`https://freeapilist.dev/api/v1/apis.json`](https://freeapilist.dev/api/v1/apis.json) with a 1-hour local cache.

## Terminal CLI

Run directly with `npx` (once published to npm) or from a local checkout:

```sh
# Search keyless weather APIs with at least 10,000 requests/day
npx freeapilist search forecast --category weather --no-key --min 10000 --period day

# Inspect a single API's quota, endpoints, commercial terms, and docs URL
npx freeapilist show open-meteo

# List all 41 categories with total, no-key, and commercial-allowed counts
npx freeapilist categories

# Get direct links to the 60-second JSON PR builder
npx freeapilist submit my-api
```

From a local clone of [`freeapilist/freeapilist`](https://github.com/freeapilist/freeapilist):

```sh
node packages/freeapilist/cli.mjs search "exchange rates" --no-key
```

## AI Coding Agents (MCP Server)

Add `freeapilist` to your MCP client configuration (`mcpServers`) to give your AI coding assistant live access to `search_free_apis`, `get_free_api`, `list_api_categories`, and `build_listing_submission_url`:

```json
{
  "mcpServers": {
    "freeapilist": {
      "command": "npx",
      "args": ["-y", "freeapilist", "mcp"]
    }
  }
}
```

Or using a local repository clone:

```json
{
  "mcpServers": {
    "freeapilist": {
      "command": "node",
      "args": ["/absolute/path/to/freeapilist/packages/freeapilist/cli.mjs", "mcp"]
    }
  }
}
```

### Exposed MCP Tools

| Tool | Description |
| --- | --- |
| `search_free_apis` | Filter APIs by `query`, `category`, `no_key`, `commercial`, `min_limit`, `period`, and `limit` |
| `get_free_api` | Inspect full terms, quota, auth mode, endpoints, and official docs for a `slug` |
| `list_api_categories` | Summarize all 41 categories with total, keyless, and commercial counts |
| `build_listing_submission_url` | Generate pre-filled `/submit/#builder` and GitHub PR links to contribute a new API |

## License

[MIT](../../LICENSE) — Star or contribute at [github.com/freeapilist/freeapilist](https://github.com/freeapilist/freeapilist).
