# FreeAPIList release checklist

The planned public address is `https://freeapilist.dev`. GitHub hosts the code and reviews, Railway Websites serves the static site, and Cloudflare manages DNS and incoming mail. Local builds default to `noindex,follow` and send no analytics. Each API has a separate HTML page and a canonical URL.

Treat this checklist as a plan. A local build does not publish the repository, create a hosted service or activate email.

## Before publication

- The planned repository is `freeapilist/freeapilist`, owned by [@freeapilist](https://github.com/freeapilist). Before creating it, verify that `gh api user --jq .login` returns `freeapilist` and check for an existing repository under that account. Keep the [project settings](../src/lib/project.json), contribution links, Worker configuration and [code owners](../.github/CODEOWNERS) aligned with the repository.
- Check Git author and committer identities **before the first commit**. Use the account's [GitHub-provided noreply address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address) for private personal email. Keep the actual mail destination in Cloudflare only.
- Review the public file list, including hidden files. Keep private staging, credentials, payment records, the discarded design experiment and build output out of Git. Keep the [third-party license notices](../public/third-party) in the release.
- Rehearse a clean install and the [verification commands](../README.md#build-and-verify). Publish the GitHub repository once the source, catalog and public attribution are ready. The npm package's `private` flag prevents accidental registry publication.

## 1. Establish the reviewed branch

- Confirm write access and enable Issues and private vulnerability reporting. Only grant Railway access to this repository. Bootstrap the reviewed source on `main` and check that the first GitHub Actions run passes.
- Require pull requests and the passing `verify` check on `main`. Once a second maintainer can review changes, require approvals and dismiss stale approvals. Do not enable paid placements until the separate sponsorship review controls are in place. Review changes to CI and disable force pushes and branch deletion.
- Check one suggestion and one correction using the issue forms. On a test pull request, confirm an invalid source fails and the corrected entry passes. Confirm that merging is the only way a new entry reaches production. The local tests validate links and build behavior. A hosted run is still required.

## 2. Provision the static website

Create a [Railway Website](https://docs.railway.com/websites) from the approved GitHub repository. Verify the intended workspace before provisioning. Keep preview deployments isolated from production credentials.

| Setting | Value |
| --- | --- |
| Production branch | `main` with [Wait for CI](https://docs.railway.com/deployments/github-autodeploys) enabled |
| Root | Repository root |
| Node | `24.21.0` from [the version file](../.nvmrc) |
| Build command | `npm run build` |
| Output directory | `dist` |
| Start command and fallback file | Leave both empty. Keep [Staticfile](../Staticfile) at the repository root to disable Railpack's automatic homepage fallback. |
| Initial production and all previews | `PUBLIC_LAUNCH=false` |
| Analytics, sponsor service and secrets | Leave unset for the directory launch |

Confirm a **static** release. Open the temporary Railway URL, test search, category browsing and a direct reload of `/api/open-meteo/`. Inspect the raw HTML for the API title and canonical URL. Ensure `/api/v1/apis.json` returns JSON with the `X-Robots-Tag` from [the release headers](../public/_headers).

Request a missing route such as `/api/_missing_/` and verify HTTP 404 and the “Page unavailable” page. [Railpack detects Astro as a static site](https://railpack.com/languages/node/#static-sites) and can serve the homepage with HTTP 200 for unknown routes even when Railway's fallback field is empty. The `index_fallback: false` setting prevents this.

## 3. Confirm domain ownership, DNS and TLS

1. Verify ownership and registration status with the registrar. A [clientHold status](https://www.icann.org/resources/pages/epp-status-codes-2014-06-16-en) prevents normal DNS publication. Resolve it with the registrar. A transfer lock alone is a different status.
2. Run `npm run launch:check -- --dns-only` to check registry status, Cloudflare delegation and address records. The address check will fail until the website is connected. Keep existing mail and verification records.
3. Add the apex custom domain in Railway. Copy both the exact CNAME target and ownership TXT record from [Railway’s custom domain instructions](https://docs.railway.com/networking/domains/working-with-domains). Use [Cloudflare apex flattening](https://developers.cloudflare.com/dns/cname-flattening/) and begin with DNS-only resolution. Confirm origin certificate issuance. If proxying, use Full (strict) and recheck HTTPS.
4. Configure a permanent redirect for `www` to the apex, preserving the path and query. Verify both HTTPS hostnames and HTTP redirects. If the site is proxied, set a Cloudflare response header rule for filtered search URLs with `X-Robots-Tag: noindex, follow`. Keep these URLs crawlable.
5. Before indexing, run `npm run launch:check`. It checks registry status, DNS, canonical URLs, robots tags, the sitemap, 404 handling, repository visibility and both GitHub issue forms. Verify the hosted site's certificate and confirm the GitHub edit links point to the right owner.

### Email

1. The planned contact address is `info@freeapilist.dev`. In [Cloudflare Email Routing](https://developers.cloudflare.com/email-service/get-started/route-emails/), inspect any existing MX and SPF records before onboarding. Keep the forwarding destination private. Verify it using the confirmation message sent to the destination inbox.
2. Route only `info@freeapilist.dev` to the verified inbox. Keep catch-all disabled. Run `npm run launch:check -- --dns-only --mail` to check for MX records. Test delivery from a different mailbox and confirm arrival. DNS alone cannot verify a forwarding rule.
3. For human replies, configure a mailbox or authenticated [Gmail send-as identity](https://support.google.com/mail/answer/22370?hl=en) with a domain-authorized SMTP service. Test From, Reply-To, SPF, DKIM and DMARC at an independent recipient before publishing the address. Confirm the personal destination remains private.
4. Treat automated notifications separately. [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/) is for transactional messages. On Workers Free, sends are limited to verified destinations. Review the [current pricing](https://developers.cloudflare.com/email-service/platform/pricing/) before enabling delivery to other recipients. Keep any credentials out of Astro and all public environment variables.

## 4. Enable indexing and optional measurement

- Use a Search Console domain property verified via DNS, or set `PUBLIC_GOOGLE_SITE_VERIFICATION` to the HTML verification token for a URL-prefix property. Verify ownership.
- If using PostHog, configure the dedicated project’s public token and region in Railway. The integration sends a random page identifier, pathname and event name for visits and filter changes. It omits raw queries, keys, saved items and email addresses. Review the notice and consent requirements for the intended audience before enabling it. Leaving the key blank disables capture.
- When release checks pass, set `PUBLIC_LAUNCH=true` in production only and rebuild. Run `npm run launch:check -- --indexed` and inspect a filtered search manually. Submit `https://freeapilist.dev/sitemap.xml` to Search Console and monitor indexing, errors and search impressions.
- Test a real reviewed merge through Railway, then check that the previous release is available for rollback. For urgent withdrawals, remove bad records from the reviewed set, rebuild and purge stale caches. Update the baseline in `scripts/audit.mjs` if a deliberate removal takes the catalog below its launch threshold.

### Operating the directory

| Event | Maintainer action |
| --- | --- |
| New suggestion or correction | Check the provider's docs, terms and duplicate listings. Keep the evidence with the proposed change, review the pull request and merge after verification. |
| New release | Check the GitHub Actions result and Railway deployment for the merged revision. Verify an affected page, the JSON export and sitemap. |
| Broken release | Roll back to the last working Railway deployment, confirm recovery on the public domain, then fix the source through a pull request. |
| Incoming support mail | Reply from the tested domain identity. Remove personal details before transferring a suggestion to a public issue. |
| Private disclosure | Follow the [reporting policy](../SECURITY.md). Keep sensitive details in the private report. |

## 5. Enable sponsorships

Keep checkout paused until each environment is ready. The site can launch with free submissions and the house pick alone.

1. Run `npm run paypal:plans` for an offline preview. It reads the same USD prices as the website and Worker. Follow the [Worker setup](../workers/sponsor-webhook/README.md) for a sandbox merchant app, private R2 bucket, webhook registration and secrets. For an existing set of matching plans, configure their IDs directly.
2. To create missing plans, load `PAYPAL_ENV=sandbox`, `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` from a secure environment and run `npm run paypal:plans -- --apply`. This creates or reuses one [catalog product](https://developer.paypal.com/api/catalog-products/v1/products-create) and three [monthly plans](https://developer.paypal.com/api/subscriptions/v1/plans-create). It prints the verified plan IDs and never creates a buyer subscription. Store the IDs on the matching Worker. Stop and inspect the merchant catalog if a plan differs.
3. Configure the [GitHub App, code owners, protected branch and Railway deployment](sponsor-automation.md) for sandbox orders. Give the Astro build only `SPONSOR_WORKER_URL` and its read-only `SNAPSHOT_TOKEN` for sponsorships. Keep buyer references, PayPal keys and the admin token out of the public site. Redact query parameters on the PayPal return path from access logs.
4. Enable sandbox checkout. Complete the [payment and deployment checks](homepage-sponsorships-prd.md#5-release-gates) using actual sandbox buyers and verified webhook deliveries. Confirm the merchant can accept the $1 plan and refund subscription sales. Compare paid periods, published keys and available counts after approval, conflicts, cancellation, reversals and recovery.
5. Use independent live credentials, plans, webhook, Worker and bucket. The live provisioning command requires both `PAYPAL_ENV=live` and `npm run paypal:plans -- --apply --live`. Enable live checkout only after the sandbox checks and production access controls pass. To stop new purchases, deploy the Worker with `CHECKOUT_ENABLED="false"` and rebuild the site. Keep reconciliation running for existing buyers.
