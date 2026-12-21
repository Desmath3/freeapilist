# FreeAPIList — 1,500+ Free APIs and Public APIs

**[Browse free APIs at freeapilist.dev](https://freeapilist.dev/)** · [All categories](https://freeapilist.dev/categories/) · [Project ideas](https://freeapilist.dev/collections/) · [JSON catalog](https://freeapilist.dev/api/v1/apis.json) · [Submit an API](https://freeapilist.dev/submit/) · [Discussions](https://github.com/freeapilist/freeapilist/discussions)

FreeAPIList is an open-source directory of reviewed APIs across 41 categories. Search by provider, keyword or endpoint. Compare up to four APIs side by side to check rate limits, authentication requirements and commercial use restrictions. Each listing links to the provider’s documentation and includes example endpoints.

Looking for a weather API? [Search for `GET /v1/forecast`](https://freeapilist.dev/?q=GET%20%2Fv1%2Fforecast) and set **Min. calls** to 10,000 per day. The filter matches the provider’s published time window, so a per-minute limit won’t count as a daily allowance.

> **Star & contribute:** If FreeAPIList saves you time finding or comparing public APIs, **star this repository** to help more developers discover it. Fork the repository and add a single JSON file in [`data/apis/`](data/apis) ([contribution guide](CONTRIBUTING.md)) to list or update an API in under a minute, [suggest an API via an issue](https://github.com/freeapilist/freeapilist/issues/new?template=new-api.yml), or share what you built in [GitHub Discussions](https://github.com/freeapilist/freeapilist/discussions).

## Try a public API without an API key

Run this command in your terminal to get this repository’s details from the [GitHub REST API](https://freeapilist.dev/api/github-rest/).

```sh
curl -fsSL https://api.github.com/repos/freeapilist/freeapilist
```

The JSON response includes `description`, `homepage` and `stargazers_count`. To find more free APIs without a key, select **No API key** in the directory. Some providers still require an identifying header.

## Browse free APIs by category

Choose a category to explore its APIs on the website, or open an example JSON file to see how the repository records endpoints and limits.

| Category | What you can do | Example JSON file |
| --- | --- | --- |
| [Weather](https://freeapilist.dev/category/weather/) | Get an hourly rain forecast | [Open-Meteo](data/apis/open-meteo.json) |
| [Development](https://freeapilist.dev/category/development/) | Look up a public repository | [GitHub REST API](data/apis/github-rest.json) |
| [Finance](https://freeapilist.dev/category/finance/) | Compare exchange rates by date | [Frankfurter](data/apis/frankfurter.json) |
| [Geolocation](https://freeapilist.dev/category/geolocation/) | Find the time zone for an IP address | [ProWebLook GeoIP](data/apis/proweblook-geoip.json) |
| [Open data](https://freeapilist.dev/category/open-data/) | Query relationships between people and places | [Wikidata](data/apis/wikidata.json) |
| [AI](https://freeapilist.dev/category/ai/) | Generate text or embeddings | [Workers AI](data/apis/workers-ai.json) |
| [Entertainment](https://freeapilist.dev/category/entertainment/) | Find the next episode of a TV show | [TVmaze](data/apis/tvmaze.json) |
| [Science](https://freeapilist.dev/category/science/) | Show NASA’s daily astronomy image or video | [NASA Astronomy Picture of the Day](data/apis/nasa-apod.json) |
| [Books](https://freeapilist.dev/category/books/) | Find a book by title or author | [Open Library](data/apis/open-library.json) |
| [Transport](https://freeapilist.dev/category/transport/) | Check bike and dock availability | [CityBikes](data/apis/citybikes.json) |
| [Animals](https://freeapilist.dev/category/animals/) | Compare dog breeds by lifespan | [Breed Health Score](data/apis/breed-health-score.json) |
| [Anime](https://freeapilist.dev/category/anime/) | Look up anime airing schedules with GraphQL | [AniList](data/apis/anilist.json) |
| [Security](https://freeapilist.dev/category/security/) | Check a URL for scam indicators | [Bewary](data/apis/bewary.json) |
| [Art & Design](https://freeapilist.dev/category/art-design/) | Find open-access artwork | [The Met Collection API](data/apis/met-museum.json) |
| [Authentication](https://freeapilist.dev/category/authentication/) | Discover OpenID Connect settings | [Auth0](data/apis/auth0.json) |
| [Birth Charts & Transits](https://freeapilist.dev/category/birth-charts/) | Calculate a natal chart from birth details | [FreeAstroAPI](data/apis/freeastroapi.json) |
| [Blockchain](https://freeapilist.dev/category/blockchain/) | List supported networks and block explorers | [Etherscan](data/apis/etherscan.json) |
| [Business](https://freeapilist.dev/category/business/) | Look up Belgian company registrations | [Belfirm](data/apis/belfirm.json) |
| [Calendar](https://freeapilist.dev/category/calendar/) | Find holidays by Indian state | [India Calendar API](data/apis/india-calendar.json) |
| [Cloud Storage](https://freeapilist.dev/category/cloud-storage/) | Track changes in a folder | [Dropbox API](data/apis/dropbox.json) |
| [Continuous Integration](https://freeapilist.dev/category/continuous-integration/) | Check a project’s latest pipeline runs | [CircleCI](data/apis/circleci.json) |
| [Cryptocurrency](https://freeapilist.dev/category/cryptocurrency/) | Look up prices and market capitalization | [CoinLore](data/apis/coinlore.json) |
| [Data Validation](https://freeapilist.dev/category/data-validation/) | Validate an electronic invoice | [Attestwire](data/apis/attestwire.json) |
| [Dictionaries](https://freeapilist.dev/category/dictionaries/) | Look up definitions and pronunciations | [Free Dictionary API](data/apis/free-dictionary.json) |
| [Documents & Productivity](https://freeapilist.dev/category/productivity/) | Read records from an Airtable base | [Airtable Web API](data/apis/airtable.json) |
| [Email](https://freeapilist.dev/category/email/) | Send a contact form submission by email | [EmailJS](data/apis/emailjs.json) |
| [Environment](https://freeapilist.dev/category/environment/) | Check air quality by ZIP code | [AirNow API](data/apis/airnow.json) |
| [Events](https://freeapilist.dev/category/events/) | Browse event categories | [Eventbrite](data/apis/eventbrite.json) |
| [Food & Drink](https://freeapilist.dev/category/food/) | Find ingredients by barcode | [Open Food Facts](data/apis/open-food-facts.json) |
| [Games & Comics](https://freeapilist.dev/category/games/) | Search for amiibo figures by character | [AmiiboAPI](data/apis/amiiboapi.json) |
| [Government](https://freeapilist.dev/category/government/) | Find tables in Sweden’s statistical database | [Statistics Sweden PxWebApi](data/apis/scb-pxweb.json) |
| [Health](https://freeapilist.dev/category/health/) | Find medication label revisions | [DailyMed](data/apis/dailymed.json) |
| [Horoscopes](https://freeapilist.dev/category/horoscopes/) | Show today’s horoscope for a zodiac sign | [FreeHoroscopeAPI](data/apis/freehoroscopeapi.json) |
| [Jobs](https://freeapilist.dev/category/jobs/) | Look up US federal pay plans | [USAJOBS](data/apis/usajobs.json) |
| [Music](https://freeapilist.dev/category/music/) | Get an album’s track list | [Discogs API](data/apis/discogs.json) |
| [News](https://freeapilist.dev/category/news/) | Search headlines by language and country | [GNews API](data/apis/gnews.json) |
| [Shopping](https://freeapilist.dev/category/shopping/) | Look up electronic component specifications | [DigiKey Product Information](data/apis/digikey-product-information.json) |
| [Social](https://freeapilist.dev/category/social/) | Find descriptions of custom feeds | [Bluesky Public API](data/apis/bluesky.json) |
| [Sports](https://freeapilist.dev/category/sports/) | Explore Formula One circuits and race results | [Jolpica F1](data/apis/jolpica-f1.json) |
| [Tarot & Divination](https://freeapilist.dev/category/divination/) | Draw three random tarot cards | [Tarot-API.com](data/apis/tarot-api-lindseyb.json) |
| [Vedic Astrology](https://freeapilist.dev/category/vedic-astrology/) | Get today’s panchang for a city | [KundliDost API](data/apis/kundlidost.json) |

## Build a project with public APIs

- [Bike commute planner](https://freeapilist.dev/collections/bike-commute/) pairs CityBikes station availability with an Open-Meteo rain forecast.
- [Developer news digest](https://freeapilist.dev/collections/developer-digest/) connects Hacker News stories to GitHub repositories and PyPI releases.
- [Personal reading list](https://freeapilist.dev/collections/reading-list/) matches Open Library editions with HathiTrust records and LibriVox audiobooks.

## Run locally

Use Node 24.21 and Python 3.9 or later. The website needs no database, private data or analytics account.

```sh
npm ci
npm run dev
```

Open the URL printed by Astro. Use ⌘K or Ctrl+K to focus search. Bookmarks, comparisons, layout preferences and category shortcuts stay in your browser.

## List your API

[Create a JSON listing in `data/apis/`](https://github.com/freeapilist/freeapilist/new/main/data/apis), [suggest a free API on GitHub](https://github.com/freeapilist/freeapilist/issues/new?template=new-api.yml), [start from freeapilist.dev/submit](https://freeapilist.dev/submit/), or join [GitHub Discussions](https://github.com/freeapilist/freeapilist/discussions) to ask questions and share projects. Maintainers who prefer email can [request a personal invitation](https://freeapilist.dev/submit/#invitation) when requests are open. GitHub issues and pull requests work without an invitation. Keep email addresses and private credentials out of issues, discussions and pull requests.

## Catalog

[Download the full catalog](https://freeapilist.dev/api/v1/apis.json) or browse the [individual JSON files](data/apis). Each object describes one API. For example, this command uses `jq` to list weather APIs with no authentication requirement and print their documentation links.

```sh
curl -fsSL https://freeapilist.dev/api/v1/apis.json |
  jq -r '.[] | select(.category == "weather" and .auth == "none") | [.name, .docs] | @tsv'
```

See the [field definitions](CONTRIBUTING.md#edit-a-listing) and the [API page template](src/pages/api/%5Bslug%5D.astro).

### CLI and MCP server

[`packages/freeapilist`](packages/freeapilist/README.md) provides a zero-dependency Node.js CLI and a Model Context Protocol (`stdio`) server backed by `/api/v1/apis.json`:

```sh
node packages/freeapilist/cli.mjs search forecast --category weather --no-key
node packages/freeapilist/cli.mjs show open-meteo
node packages/freeapilist/cli.mjs categories
```

To expose `search_free_apis`, `get_free_api`, `list_api_categories` and `build_listing_submission_url` to Claude Code, Cursor, Windsurf or Antigravity, point an MCP `stdio` entry at `node /path/to/freeapilist/packages/freeapilist/cli.mjs mcp` (or `npx -y freeapilist mcp` once published to npm).

### How we review APIs

APIs qualify if they offer ongoing free access or a recurring free allowance. Time-limited trials and one-time credits don’t qualify. For each listing, we check the provider’s documentation, test public endpoints where possible and record the review date.

Free plans can have rate limits, attribution requirements, commercial restrictions or overage fees. Check the provider’s current terms before using an API in production. We don’t continuously monitor uptime or response quality.

[Suggest an API or submit a correction](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [Review private candidates](docs/imports.md) · [Release checklist](docs/launch.md)

### Add a badge to your project

Open your API’s listing and choose **Get badge code**. Copy the Markdown into your README or the HTML into your website. Both versions link to your listing and use the same [static SVG](public/badges/listed.svg). The badge shows that your API appears in the directory. It makes no uptime or endorsement claims.

## Build and verify

```sh
npm run format:check
npm run lint
npm audit --audit-level=high
npm test
npm run check
npm run build
npm run test:sponsor-build
node scripts/test-release-gates.mjs
npx playwright install chromium
npm run test:e2e
npm run preview
```

Open the **Directory checks** summary on a pull request for the catalog diff, evidence, warnings and test outcomes. See [contributor checks](CONTRIBUTING.md#check-your-changes) and the [release and rollback guide](docs/launch.md#release-verification-and-rollback).

The build creates static HTML and a read-only JSON export at `/api/v1/apis.json`. It checks catalog coverage, matching filenames, canonical URLs, breadcrumbs, robots directives, internal links and sitemap membership. CI also exercises the browser flows. For a separate, offline million-row import test, run `python3 scripts/scale.py`. This uses synthetic input inside a temporary folder.

## Sponsorships

Visit `/sponsor/` to compare placements and preview a booking for a reviewed API. Monthly subscriptions cost $1 for one category, $5 for one of three homepage spots or $10 for the single desktop sidebar spot. The homepage house pick leaves all paid inventory available. The sidebar partner appears only during an approved paid period, when the viewport has enough room.

The website works without payment credentials. A Cloudflare Worker verifies PayPal payments and tracks paid periods in private R2 storage. A maintainer reviews each new placement before publication. A static build joins the approved copy in `data/sponsors.json` with a read-only payment snapshot. The public `/api/v1/sponsorships.json` reports available counts, published placement keys and checkout status.

`npm run test:sponsor-build` runs three isolated builds against a local test service. It checks approved, pending and expired bookings, disables paid content during outages, and scans public output for leaked credentials and payment references. Two simulated outages produce expected warnings.

Start with the [sponsorship launch steps](docs/launch.md#5-enable-sponsorships). See the [approved design and requirements](docs/homepage-sponsorships-prd.md), [PayPal Worker setup](workers/sponsor-webhook/README.md) and [review and deployment guide](docs/sponsor-automation.md).

## Architecture

Astro builds pages with TypeScript and Tailwind CSS. The browser searches a normalized index embedded in the rendered cards. It displays the first 12 matches, then loads more from that local set. There are no search API calls. Only records in `data/apis/` contribute to the organic API results and the API catalog export. Source metadata and catalog review decisions stay in a separate Git-ignored SQLite database.

The local search and full-site build suit the reviewed set. Keep bulk data private. Before publishing at a much larger scale, move canonical providers, products, versioned operations and review history into PostgreSQL. Rebuild changed product pages, affected categories, collections and sitemap shards incrementally. Use a separate Elasticsearch index of approved records and measure relevance, latency, operating cost and hosting choices before selecting a provider. Keep stable slugs and remove withdrawn listings from both the index and published files.

Provider claims are a future workflow. Verify a business email privately, validate the provider’s domain, and require maintainer approval. Never put verification messages, addresses or tokens into public issues or commits.

## License

[MIT](LICENSE) covers the project. Provider names, marks, data and API use remain subject to their respective owners’ terms.

The [candidate importer](docs/imports.md) supports [public-apis/public-apis](https://github.com/public-apis/public-apis). Candidates undergo separate review before inclusion. The release includes the [upstream MIT notice](public/third-party/public-apis.txt), [Inter font license](public/third-party/inter.txt) and [Lucide and Feather notices](public/third-party/lucide.txt).
