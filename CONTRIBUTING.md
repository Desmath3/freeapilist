# Contribute to FreeAPIList

[Suggest an API](https://github.com/freeapilist/freeapilist/issues/new?template=new-api.yml) or [report a correction](https://github.com/freeapilist/freeapilist/issues/new?template=correction.yml) with a link to the provider’s documentation. You can also [generate a pre-filled JSON pull request](https://freeapilist.dev/submit/#builder) or open a pull request directly.

## What qualifies

Include services with ongoing public access or a recurring free allowance. Exclude time-limited trials, one-time credits and offers that require a paid subscription. Disclose any billing setup, automatic overage charges or usage restrictions. Never include credentials or personal account data.

Search [the catalog](data/apis) by product and provider before adding a file. Keep related endpoints, plans and versions together in one listing. If free access ends, report the change with the provider’s announcement or pricing page.

## Edit a listing

Use [github-rest.json](data/apis/github-rest.json) as a working example. The [schema](src/lib/schema.ts) defines the accepted fields and category IDs.

| Field | What to enter |
| --- | --- |
| `slug` | A stable lowercase ID with words separated by hyphens. Save it as `data/apis/<slug>.json`. |
| `name`, `provider` | The product name and the organization or community responsible for it. |
| `category`, `tags` | One existing category ID and at least two useful search terms. |
| `description` | One original sentence explaining what a developer can do with the API. |
| `summary` | Optional shorter card description of up to 52 characters. |
| `auth` | The simplest supported free access method. Use `none`, `key`, `oauth`, `header` for a required identifying header, or `account`. |
| `commercial` | Use `allowed` when the provider permits commercial use, `restricted` for explicit limits and `unknown` when the terms are unclear. |
| `quota` | A documented request count such as `{"limit": 60, "period": "hour"}`, or `null` when a single count would mislead. |
| `allowance` | Optional short label for nonstandard limits or confirmed uncapped access. Explain it in the terms. |
| `terms` | Summarize the free scope, other limits, attribution and payment requirements. Include restrictions such as per-IP limits or shared quotas. |
| `docs`, `source` | Public HTTPS links to the API reference and the provider’s evidence of free access. The same page may cover both. |
| `reviewed` | The date you personally checked the evidence, in `YYYY-MM-DD` format. Keep the existing date for copy edits. |
| `endpoints` | At least one documented method and path such as `GET /repos/{owner}/{repo}`. Omit the host, query parameters, fragments and credentials. |

Use the provider’s original time window for `quota`. Choose a window from `periods` in the schema. For example, use `{"limit":20,"period":"10 seconds"}` for 20 requests every 10 seconds. Leave `quota` as `null` when a single request count would be misleading. Record character, token and compute allowances in `terms` as well.

## Link behavior

Every external web link ends with one small up-right arrow (↗) and opens in a new tab. Screen readers announce “Opens in a new tab.” Internal links stay in the current tab. Use a right arrow (→) when an internal link needs a directional cue.

Supply plain URLs in `docs` and `source`. In Astro templates, use [Link](src/components/Link.astro) for external or contributor-provided destinations. It adds the arrow, accessible description, target and `noopener` automatically, preserving labels such as `sponsored`. Leave the arrow out of link text.

## Check your changes

CI uses Node.js 24.21.0 and Python 3.12. Run the following from the repository root to reproduce the checks on Linux.

```sh
npm ci
npm run format:check
npm run lint
npm audit --audit-level=high
npm test
npm run check
PUBLIC_LAUNCH=false npm run build
npm run test:sponsor-build
PUBLIC_LAUNCH=true npm run build
PUBLIC_LAUNCH=false npm run build
node scripts/test-release-gates.mjs
npx playwright install --with-deps chromium
npm run test:e2e
```

The sponsorship tests use a local service with synthetic orders. They require no PayPal credentials. Two simulated outages produce expected warnings.

On macOS or Windows, use `npx playwright install chromium` for the browser install step. Run `npm run dev` to preview the directory and check that the listing appears in search, opens from its category and links to the right documentation.

## What happens to your pull request

Describe what changed, link your sources and summarize the checks you ran. First-time contributors may need a maintainer to start the workflow. Open the **Directory checks** run summary to see the changed fields, evidence, warnings and failures. Push a correction to the same branch to run the checks again. Never submit keys, referral links, payment information or private URLs.

| Change | Automated checks |
| --- | --- |
| Documentation only | Security, workflow validation, formatting, lint, types, build, site audit and Chromium smoke tests including axe |
| Catalog only | The same checks plus unit, Worker and catalog tests and a comparison with the base revision |
| Application, mixed or unrecognized changes | All checks plus sponsorship simulations, both indexing modes, a rollback rehearsal and the full Chromium suite |

Every push to `main` receives the full suite. Firefox and WebKit also run weekly. To reproduce those checks after a preview build, install both engines with `npx playwright install firefox webkit` and run `CROSS_BROWSER=true npm run test:e2e -- --project=firefox --project=webkit --timeout=120000`.

Documentation availability is advisory. A provider outage alone never removes a listing. A maintainer reviews price changes, evidence, domain changes, duplicate warnings and removals. Link the provider's retirement notice for each removal. More than five removals or more than 1% of the catalog requires a separate, deletion-only maintainer PR. Keep sponsorship changes separate from community submissions.
