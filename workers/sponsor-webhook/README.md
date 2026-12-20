# FreeAPIList subscription Worker

The static site uses the Worker for checkout and buyer receipts. Its build reads a sanitized inventory snapshot. The private R2 bucket holds a conditional inventory record and a retry queue. [Review and publication](../../docs/sponsor-automation.md) describes the GitHub App, repository protection and Railway deployment.

## Configure the sandbox

1. Run Wrangler 4 from this directory. The top-level environment is the sandbox. Replace the staging site origin, sandbox repository and private R2 bucket name in `wrangler.toml` with the intended test resources. Use an origin without a trailing slash. The site must serve its own reviewed catalog at `/api/v1/apis.json`.
2. Create the private bucket with `wrangler r2 bucket create freeapilist-sponsors-sandbox` if using the configured name. Keep public bucket access disabled. Check the bundle with `wrangler deploy --dry-run --env=""`, then deploy the sandbox with `wrangler deploy --env=""`. Checkout starts paused.
3. Create a first-party REST app for the PayPal sandbox business account. Use the same account for the plans, webhook and API credentials. Run `node --experimental-strip-types ../../scripts/paypal-plans.mjs` for an offline preview. To provision sandbox plans, supply the sandbox client credentials and `PAYPAL_ENV=sandbox` in a private shell and add `--apply`. Store the returned IDs as Worker secrets. Each plan must have one indefinite monthly USD cycle, the shared fixed price, zero taxes and setup fees, automatic outstanding balance billing off, and a payment failure threshold of one. [PayPal subscriptions](https://developer.paypal.com/api/subscriptions/v1/)
4. Register the deployed Worker's HTTPS `/webhook` URL on the same app. Select the events below and save the webhook ID. For a dedicated app and the default Worker names, use the optional registration command below. Test with actual sandbox payments. The Worker sends the original notification JSON for [PayPal signature verification](https://developer.paypal.com/api/rest/webhooks/rest/). PayPal's simulator cannot verify this postback or provide a paid subscription. See the [subscription events](https://developer.paypal.com/subscriptions/webhooks/).
5. Set each secret with `wrangler secret put NAME --env=""`. Enter values at the prompt. Configure the matching repository and Railway environment, then enable the sandbox by changing its `CHECKOUT_ENABLED` string to `"true"`, redeploying the Worker and rebuilding the site. Check that only the staging site can initiate browser checkout.
6. Exercise each tier with sandbox buyers, confirm a review PR, verify inventory after a merge, then reject a second order and confirm the full refund in the buyer and merchant accounts. Also test conflicting payments, cancellation through the paid date, suspended billing, webhook redelivery, reversal, delayed refunds and publication recovery. The local tests mock external services.

| Secrets                                                                               | Purpose                                                                                    |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MERCHANT_ID`, `PAYPAL_WEBHOOK_ID` | Credentials, business account ID and webhook registration for this environment             |
| `PAYPAL_PLAN_CATEGORY`, `PAYPAL_PLAN_FEATURED`, `PAYPAL_PLAN_SIDEBAR`                 | Three distinct PayPal plan IDs                                                             |
| `SNAPSHOT_TOKEN`                                                                      | Independent high-entropy bearer token shared with the static build and the review workflow |
| `ADMIN_TOKEN`                                                                         | Separate high-entropy bearer token for trusted review decisions and manual reconciliation  |
| `GITHUB_TOKEN`                                                                        | Repository-scoped dispatch credential described in the automation guide                    |

The site and trusted workflow use `SPONSOR_WORKER_URL` for this Worker's origin. Set `SITE_ORIGIN` to the matching site in both the build and the workflow. The private snapshot includes `siteOrigin` and `paypalEnvironment`. The canonical site accepts live billing only. Staging requires sandbox billing. Deploy the Worker before updating the consumers. A mismatch disables checkout and paid placements in the build and fails the publication audit. Keep billing credentials, private ledger records and buyer references out of site builds, repository files and workflow logs.

### Optional webhook registration

Deploy with checkout paused and set a distinct `SNAPSHOT_TOKEN` for this Worker. In a private shell, supply that token, `SITE_ORIGIN`, the verified `SPONSOR_WORKER_URL` from your own Wrangler deployment, and the PayPal credentials from step 3. From this directory run `node --experimental-strip-types ../../scripts/paypal-plans.mjs --apply --webhook` for sandbox. Registration supports the default `workers.dev` names in this configuration. For a custom domain, register manually.

The command checks the private snapshot, registers or reuses the [app webhook](https://developer.paypal.com/docs/api/webhooks/v1/), and reads back its URL and exact events before provisioning plans. It stops on an unrelated or mismatched listener. Inspect the app before retrying. Keep the resulting IDs private. Nothing in this command starts subscriptions or enables checkout. Use separate credentials and add `--live` with `PAYPAL_ENV=live` only after sandbox verification.

### Webhook events

- `BILLING.SUBSCRIPTION.CREATED`, `BILLING.SUBSCRIPTION.ACTIVATED`, `BILLING.SUBSCRIPTION.UPDATED`
- `BILLING.SUBSCRIPTION.CANCELLED`, `BILLING.SUBSCRIPTION.SUSPENDED`, `BILLING.SUBSCRIPTION.EXPIRED`, `BILLING.SUBSCRIPTION.PAYMENT.FAILED`
- `PAYMENT.SALE.COMPLETED`, `PAYMENT.SALE.REFUNDED`, `PAYMENT.SALE.REVERSED`

## Refund setup

Both environments default to `PAYPAL_REFUND_API = "v2"`. Test a rejected subscription with the merchant's sandbox account before enabling live checkout. The Worker reads the capture using the subscription transaction ID. It requires a completed capture with that exact ID, the tier's full USD amount and a matching merchant whenever PayPal supplies a payee. It then submits a full refund with a persisted request ID and checks pending refunds by refund ID. [Capture details](https://developer.paypal.com/api/payments/v2/captures-get) · [Refund a capture](https://developer.paypal.com/api/payments/v2/captures-refund) · [Refund status](https://developer.paypal.com/api/payments/v2/refunds-get)

For a merchant whose sandbox proves subscription transactions are sale-only, explicitly set `PAYPAL_REFUND_API = "v1"` in that environment and verify a new rejected booking end to end. This opts into PayPal's deprecated [sale refund API](https://developer.paypal.com/api/deprecated/payments/v1/). Confirm the merchant's access before using this option.

The Worker records the API in R2 before sending the first request. Retries and pending refunds stay on that API through configuration changes. Previously recorded refund IDs without an API version continue polling v1. A missing capture, merchant or amount mismatch, or failed request leaves the order pending for private reconciliation. Inspect the original transaction and any existing refund in PayPal before intervening. The Worker never switches APIs automatically after a failed call.

## Operations

Only a completed, matching PayPal transaction can reserve inventory. UTC coverage ends on the day before the next billing date. For a missing or stale next date, the Worker applies the plan's calendar month to that sale. Later failed collections cannot stretch the recorded period.

Every 15 minutes the Worker rotates through up to 16 paid subscriptions and fills an 18-order batch with unconfirmed checkouts. After 30 days, an unpaid record becomes eligible for removal only when a fresh PayPal check confirms pending approval, cancellation or expiry, with no unsettled transactions or queued work. Investigate unresolved records privately. Conditional R2 writes protect the order of inventory claims. Failed actions become eligible for retry after two minutes, with up to six processed per drain. The daily GitHub workflow also requests reconciliation and rebuilds at 00:15 UTC. Trigger that workflow manually after service recovery.

Alert on Worker exceptions, repeated dispatch or refund failures, partial or unmatched refunds, and failed publication checks. Investigate affected sales privately in PayPal and R2. The read-only `GET /snapshot` uses `SNAPSHOT_TOKEN`. The trusted workflow uses `ADMIN_TOKEN` for `GET /placement/{key}`, `POST /decision/{key}` with a boolean `approved`, and `POST /reconcile`. Buyer receipts use their independent session reference via `POST /status`.

## Live activation and pause

Follow the [release gates](../../docs/homepage-sponsorships-prd.md#5-release-gates), including merchant eligibility, $1 fees and sandbox refund verification. Provision separate live resources and secrets with `--env live`. Set the live origin, repository and live plan IDs. Verify the live bundle with `wrangler deploy --dry-run --env live`. Enable checkout only once the live workflow and site point to the matching Worker. To pause new orders, set that environment's `CHECKOUT_ENABLED` to `"false"`, redeploy the Worker and rebuild the site. Reconciliation and existing paid periods continue.
