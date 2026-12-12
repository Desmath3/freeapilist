# FreeAPIList homepage and PayPal sponsorships

**Product requirements · 11 December 2026 · Design approved**

[Open the prototype](mockup/index.html) · [Desktop preview](mockup/desktop.png) · [Mobile preview](mockup/mobile.png) · [Sponsor preview](mockup/sponsor.png)

Developers should be able to tell what they can build for free before they open a provider’s docs. API publishers can buy clearly labeled visibility while the community retains a free submission path and independent editorial review.

The [website](../src/pages/sponsor/index.astro) uses the reviewed catalog and a separate [PayPal service](../workers/sponsor-webhook/README.md). Follow the [launch steps](launch.md#5-enable-sponsorships) before accepting payments. The linked design prototype remains a standalone simulation. Its sample bookings exist only for the current browser session and never contact PayPal. Reload it to restore the original inventory.

## 1. What visitors see

| Screen | Required experience |
| --- | --- |
| [Directory](mockup/index.html#/) | Lead with “Find a free API”, a short explanation, prominent search and filters. Show reviewed API and category counts plus the project’s MIT license. Keep the first organic listings visible at 1440 × 900. |
| [Category](mockup/index.html#/category/weather/) | Show a single relevant sponsor above that category’s results. When available, offer a quiet link to book the selected category. |
| [API details](mockup/index.html#/api/open-meteo/) | Show the free allowance, authentication, commercial terms, evidence, review date, endpoints and provider docs. Keep save and compare available. |
| [Sponsor](mockup/index.html#/sponsor/) | Lead with “Put your API in front of developers”. Show each placement in context, monthly USD price, availability, automatic renewal, review policy, cancellation and refund terms. |
| [Submit API](mockup/index.html#/submit/) | Keep GitHub suggestions and pull requests free and prominent. Link to sponsorship as an optional next step for listed APIs. All submissions enter the same review queue. |

Keep the blue and teal mark, Inter type, desktop shortcuts and mobile drawer. Use a compact featured strip between filters and results. Reserve pricing and checkout for Sponsor. On narrow screens, wrap controls and stack entries without horizontal scrolling.

Search matches providers, products and endpoint paths. Browser Back restores the search, active filters, pagination and reading position. Preserve ⌘K and Ctrl+K, exact quota periods, synchronized authentication filters, sorting, grid and list views, saved APIs and comparison of up to four items. Typing a query or applying any filter immediately hides the featured strip and in-flow category promotion. Clearing filters restores them. Sorting alone leaves them visible.

## 2. What publishers buy

The design snapshot contains **129 reviewed APIs in 12 categories**. In production, compute counts from the reviewed catalog at build time. Each populated category adds one sellable spot.

| Placement | Monthly USD | Capacity in the snapshot | At full occupancy |
| --- | ---: | ---: | ---: |
| Category exclusive | $1 | 1 per category × 12 | $12 |
| Homepage featured | $5 | 3 | $15 |
| Global sidebar | $10 | 1 | $10 |
| **Total** | | **16** | **$37/month** |

This is a gross ceiling at the illustrated inventory, before fees and refunds. Keep tier IDs, USD amounts in cents and capacities in one configuration shared by checkout and the build. Bind each tier to a separate monthly PayPal plan per environment. Check the actual merchant account’s fees, currency support and subscription eligibility before opening the $1 tier.

- **Homepage.** Launch with ProWebLook GeoIP as a house promotion, showing 20,000 checks per month and an API key requirement. All three paid spots remain open. Put paid entries first, use the house entry only if space remains and avoid duplicate products within the strip. Include one small sponsor link.
- **Sidebar.** Show one paid partner across directory, category, collection and API detail pages when desktop height allows. Leave the space empty at launch. Hide the placement before crowding navigation or creating a second scrollbar.
- **Category.** Restrict a placement to the selected API’s own category. Show the product, pitch, free allowance, detail link and provider link. Keep this banner off the homepage.
- **Disclosure.** Label every paid promotion “Sponsored” and identify house promotions separately. Use `rel="sponsored noopener"` on paid outbound links. Always take names, allowances, authentication and destinations from the reviewed listing. Never imply guaranteed uptime or unrestricted use.

### Inventory examples

Each row links to a simulated state. The numbers show spots available. The sample sponsors illustrate the layout and imply no purchase or endorsement.

| Prototype | Categories | Homepage | Sidebar | What to check |
| --- | ---: | ---: | ---: | --- |
| [Launch](mockup/index.html#/) | 12/12 | 3/3 | 1/1 | House promotion only |
| [Partly booked](mockup/index.html?scenario=partial#/) | 11/12 | 2/3 | 0/1 | One paid homepage entry, a sidebar partner and a [Weather sponsor](mockup/index.html?scenario=partial#/category/weather/) |
| [Sold out](mockup/index.html?scenario=full#/) | 0/12 | 0/3 | 0/1 | Three paid entries replace the house promotion. [Bookings are closed](mockup/index.html?scenario=full#/sponsor/). |
| [Expired](mockup/index.html?scenario=expired#/) | 12/12 | 3/3 | 1/1 | Expired entries disappear and capacity reopens |

## 3. Self-serve booking

1. **Choose a placement.** Show remaining capacity as of the last build. Disable sold-out choices. Show a reopening date only when a confirmed end date frees a spot. An upcoming renewal does not guarantee availability.
2. **Choose a reviewed API.** Require an existing catalog slug and an eligible category for category sponsorships. Allow a plain-text tagline of up to 110 characters, defaulting to the catalog summary or description. Direct unlisted products to free submission. Apply the [contribution rules](../CONTRIBUTING.md), including ongoing free access and clear restrictions.
3. **Review the order.** Show the placement, API, category when applicable, amount due now and monthly renewal terms. Explain that payment starts the billing cycle, publication follows approval and rejected or conflicting orders receive a full refund. Let the buyer return to edit.
4. **Pay with PayPal.** Recheck inventory and eligibility server-side immediately before opening checkout. If availability changed, return the buyer to open options. A buyer who exits unpaid can retry without losing the draft.
5. **Confirm the outcome.** Show “Confirming payment” until the server verifies payment. Then show “Payment received” and “Pending review”. Publish only after a maintainer approves the placement and the static deployment succeeds.

Try the [category](mockup/index.html#/book/category/), [homepage](mockup/index.html#/book/featured/) and [sidebar](mockup/index.html#/book/sidebar/) booking forms. Inspect the [canceled checkout](mockup/index.html#/receipt/canceled/) and [refunded payment](mockup/index.html#/receipt/refunded/) examples separately. Closing checkout before payment is distinct from canceling an active subscription.

| Event | Required result |
| --- | --- |
| Two buyers pay for the last spot | The first eligible payment confirmed by the service holds the spot. Cancel the other subscription and fully refund its payment. |
| Maintainer rejects a booking | Release the hold, cancel future billing and issue a full refund. Show “Refund pending” until PayPal confirms it. |
| Successful renewal | Extend the approved placement through the verified paid period. Reuse its approved copy. |
| Buyer cancels | Stop renewal and retain visibility through the paid term. Confirm the end date to the buyer. |
| Failed renewal or suspension | Do not extend coverage. Remove the placement at the paid boundary. Recheck inventory before restoring a late payment. |
| Current payment refunded or reversed | Reconcile the affected period, withdraw uncovered visibility and rebuild. Escalate unmatched or partial refunds for private review. |

## 4. Production architecture

Keep Astro static on Railway. The directory and public JSON export work without a payment service at runtime. A separate Cloudflare Worker handles checkout and subscription status. Load PayPal only when the buyer enters checkout. The site never collects PayPal credentials or developer API keys.

### Payment and inventory

- The Worker creates a booking with an opaque reference, validates the selected product and maps the tier to its server-controlled plan. Follow [PayPal’s subscription integration](https://developer.paypal.com/subscriptions/integrate/v6) to create and verify the subscription server-side. A browser redirect alone grants no placement.
- [Verify each webhook](https://developer.paypal.com/api/rest/webhooks/) against the environment’s webhook ID. Reconcile the subscription, merchant, plan, currency, amount and paid transaction against PayPal. Treat activation and payment as distinct events. Handle completed, refunded and reversed sales alongside cancellation, suspension, failure and expiry in the [PayPal event list](https://developer.paypal.com/subscriptions/webhooks).
- Store the minimal private booking ledger in a private Cloudflare R2 object outside Git. This adds persistent payment state to the original static design without introducing a database server. The public catalog remains independent of it. Use [conditional writes](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#conditional-operations) on a single inventory snapshot so competing requests re-read capacity before retrying. Count paid holds and active bookings once. Deduplicate event and sale IDs and reconcile out-of-order events against current provider state.
- Persist pending actions before acknowledging a verified delivery. Retry failed dispatches, cancellations and refunds without repeating completed actions. Retain only the references necessary for reconciliation and disputes. Keep payer details, provider IDs, webhook bodies, secrets and billing tokens out of public files, issues, PRs, logs and analytics.

### Editorial approval and static deployment

1. The Worker sends a [repository dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#repository_dispatch) named `sponsor_update` with an opaque placement reference. A workflow on the default branch retrieves sanitized public fields and opens a PR using a repository-scoped [GitHub App token](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow).
2. Keep approved promotions in `data/sponsors.json`. A strict Zod schema validates the public placement key, tier, existing slug, category match, tagline, house flag and scheduled dates. Reject invalid ranges, duplicates and overlapping capacity. Keep `data/apis/*.json`, search ranking, review chronology and `/api/v1/apis.json` independent of payment.
3. Require [code-owner review](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) for sponsorship data, its validation and workflows. Enforce the [release checklist](launch.md) with protected `main`, stale approval dismissal and required `verify` checks. Block unauthorized sponsorship edits in CI. Use read-only PR checks with fixtures and no production secrets.
4. On a reviewed merge, the production build joins approved entries to a private, read-only snapshot of paid windows by placement key. Publish only matching, paid, eligible entries and scheduled house promotions. Changes to creative, destination or tier require fresh review. Routine renewals update the payment window without writing to `main`. If the snapshot is unavailable, keep the directory available, omit paid entries, pause checkout and alert the maintainer.
5. Use UTC for scheduling. An inclusive display end date frees capacity the next UTC day. Paid coverage comes from PayPal billing periods. A scheduled promotion cannot outlast its paid coverage. Rebuild on payment changes and reconcile daily at 00:15 UTC, including scheduled starts and expiries even when Git is unchanged. Trigger a [Railway build of the verified revision](https://docs.railway.com/integrations/api/manage-services), check the published placement and count, and retry or alert on failure. Provide a manual reconciliation trigger.

## 5. Release gates

| Gate | Acceptance evidence |
| --- | --- |
| Design review | Review desktop and mobile previews, follow all three booking paths and inspect partial, full, expired, canceled and refunded examples. Verify the mockup sends no checkout requests. |
| Directory integrity | Compare organic ordering, counts and filters with every inventory fixture. A search for `Open-Meteo GET /v1/forecast` matches 10,000 calls per day and excludes 10,000 per month. Promotions use none of `data-api`, `data-save` or `data-compare`. |
| Accessibility | Test keyboard navigation, visible focus, Escape, drawer focus return, readable disclosures and controls at widths 320, 390, 768, 1280, 1440 and 1536 px. Keep all six shortcuts at 1440 × 900 and at most 1 px of sidebar overflow at the existing 350–880 px height checks. |
| Build and governance | Run `npm test`, `npm run check`, `npm run build` and `npm run test:e2e`. Verify one H1 per page, canonical trailing slashes, Sponsor navigation, sitemap inclusion of `/sponsor/`, no private output and a rejected unauthorized PR. |
| Payment sandbox | Test every tier end to end, including duplicate and reordered deliveries, invalid signatures, simultaneous buyers, renewal, cancellation, refund, approval, failed deployment and recovery. Verify charges and public inventory agree after reconciliation. |

Enable live checkout only after the design, merchant setup, sandbox and deployment checks pass. Monitor paid bookings awaiting review, unconfirmed refunds, failed builds and mismatches between paid and published inventory. A checkout kill switch must preserve normal browsing, free submissions and reconciliation of existing subscriptions.
