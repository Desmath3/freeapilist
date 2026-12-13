# FreeAPIList

**[Browse free APIs at freeapilist.dev](https://freeapilist.dev/)**

An open-source directory of reviewed free APIs. Browse by project, compare published allowances, and search for a provider or a specific endpoint. Bookmarks, comparisons, the layout and six category shortcuts stay in the browser.

Each API has its own static HTML page with endpoints, provider documentation, usage terms and a review date. The site also exports the reviewed catalog as JSON. For an example, see [Open-Meteo](data/apis/open-meteo.json) and the [page template](src/pages/api/%5Bslug%5D.astro).

## Run locally

Use Node 24.21 and Python 3.9 or later. The website needs no database, private data or analytics account.

```sh
npm ci
npm run dev
```

Open the URL printed by Astro. Use ⌘K or Ctrl+K to focus search. Try `GET /v1/forecast`, then filter for 10,000 calls per day. The quota filter compares the exact window. It never extrapolates a burst rate to a longer allowance. A keyless result may still require an identifying header. Check each provider’s terms, including attribution and overage billing.

## Catalog

[Browse the reviewed files](data/apis) · [Suggest an API or send a PR](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [Review private candidates](docs/imports.md) · [Release checklist](docs/launch.md)

The directory counts reviewed products and populated categories at build time. Each product has an original summary, review date, provider evidence, documentation and one or more endpoint paths. We check provider documentation and sample public endpoints where possible. Availability and response quality are not monitored. Use the provider’s current terms for production decisions.

| Category | Example source file |
| --- | --- |
| Weather | [Open-Meteo](data/apis/open-meteo.json) |
| Development | [GitHub REST API](data/apis/github-rest.json) |
| Finance | [Frankfurter](data/apis/frankfurter.json) |
| Geolocation | [ProWebLook GeoIP](data/apis/proweblook-geoip.json) |
| Open data | [Wikidata](data/apis/wikidata.json) |
| AI | [Workers AI](data/apis/workers-ai.json) |
| Entertainment | [TVmaze](data/apis/tvmaze.json) |
| Science | [NASA Astronomy Picture of the Day](data/apis/nasa-apod.json) |
| Books | [Open Library](data/apis/open-library.json) |
| Transport | [CityBikes](data/apis/citybikes.json) |
| Animals | [Breed Health Score](data/apis/breed-health-score.json) |
| Anime | [AniList](data/apis/anilist.json) |
| Security | [Bewary](data/apis/bewary.json) |
| Art & Design | [The Met Collection API](data/apis/met-museum.json) |
| Authentication | [Auth0](data/apis/auth0.json) |
| Blockchain | [Etherscan](data/apis/etherscan.json) |
| Business | [Belfirm](data/apis/belfirm.json) |
| Calendar | [India Calendar API](data/apis/india-calendar.json) |
| Cloud Storage | [Dropbox API](data/apis/dropbox.json) |
| Continuous Integration | [CircleCI](data/apis/circleci.json) |
| Cryptocurrency | [CoinLore](data/apis/coinlore.json) |
| Data Validation | [Attestwire](data/apis/attestwire.json) |
| Dictionaries | [Free Dictionary API](data/apis/free-dictionary.json) |
| Documents & Productivity | [Airtable Web API](data/apis/airtable.json) |
| Email | [EmailJS](data/apis/emailjs.json) |
| Environment | [AirNow API](data/apis/airnow.json) |
| Events | [Eventbrite](data/apis/eventbrite.json) |
| Food & Drink | [Open Food Facts](data/apis/open-food-facts.json) |
| Games & Comics | [AmiiboAPI](data/apis/amiiboapi.json) |
| Government | [Statistics Sweden PxWebApi](data/apis/scb-pxweb.json) |
| Health | [DailyMed](data/apis/dailymed.json) |
| Jobs | [USAJOBS](data/apis/usajobs.json) |
| Music | [Discogs API](data/apis/discogs.json) |
| News | [GNews API](data/apis/gnews.json) |
| Shopping | [DigiKey Product Information](data/apis/digikey-product-information.json) |
| Social | [Bluesky Public API](data/apis/bluesky.json) |
| Sports | [Jolpica F1](data/apis/jolpica-f1.json) |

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
