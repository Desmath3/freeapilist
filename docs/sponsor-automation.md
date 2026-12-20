# Sponsorship review and publication

The [Sponsorships workflow](../.github/workflows/sponsors.yml) runs on the protected default branch, `main`. The Worker owns billing and sends separate `sponsor_update` events for editorial review and for publication. Each event contains an action and a public placement UUID. Never put a PayPal ID, checkout reference, payer details, raw webhook or secret in Git, a workflow input, a PR, or an issue.

## Configure GitHub Actions

GitHub [blocks `pull_request_target` by default on public repositories](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target). The sponsorship decision needs a trusted `main` checkout even when a maintainer closes a PR without merging. Before enabling that event, confirm that the decision job checks out only the protected base revision, uses read-only GitHub permissions and treats PR content as data. Never execute the review branch with environment credentials.

In **Settings → Actions → Policies**, create an active event rule scoped to the exact path `.github/workflows/sponsors.yml`. Allow the four events this file uses, `pull_request_target`, `repository_dispatch`, `schedule` and `workflow_dispatch`. Keep the default protection for other workflow files. Review this rule when renaming the file or changing its triggers.

After the next ordinary PR to `main` closes, expect a **skipped** Sponsorships run with no live jobs. A **startup failure** means the workflow never reached its job conditions. Check the run annotation and the policy's workflow path and events. A new closure exercises the current policy even if GitHub cannot retry the original run.

## Provision a sandbox first

1. Connect the intended GitHub repository and follow the [release checklist](launch.md). Use a separate repository, Worker, R2 bucket and Railway environment for sandbox orders. Bootstrap the reviewed code and workflows on `main` before testing any sponsor edits. The PR check reads its guard from the base commit.
2. Verify that `@freeapilist` has write access and add an independent reviewer with write access alongside the owner on each relevant line in [CODEOWNERS](../.github/CODEOWNERS). Check GitHub's [code owner requirements](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners). Protect `main` with required PRs, code owner approval, dismissal of stale approvals, and the required `verify` check. Disallow direct writes, forced updates and bypasses. Restrict creation and updates of `sponsor/*` branches to the review app and designated maintainers. Test an unauthorized edit to `data/sponsors.json` and confirm that CI refuses it.
3. Register a private GitHub App and install it only on this repository. Grant **Contents** and **Pull requests** read/write. Generate its private key. The [App token action](https://github.com/actions/create-github-app-token) creates short-lived installation tokens scoped to this repository. An App-created PR [triggers normal pull request checks](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow).
4. For the Worker, set `GITHUB_REPOSITORY` to `owner/repo`. Store a **separate** fine-grained token in the Worker's `GITHUB_TOKEN` secret. Restrict it to this repository with Contents write for [repository dispatch](https://docs.github.com/en/rest/repos/repos#create-a-repository-dispatch-event). Give the dispatch identity no branch protection bypass. Rotate it before expiry.
5. Connect the Railway static service to the same GitHub repository and branch. Enable Wait for CI and keep preview builds isolated from production credentials. Set `SITE_ORIGIN`, `SPONSOR_WORKER_URL` and the read-only `SNAPSHOT_TOKEN` in the site's build environment. The site's origin and PayPal mode must match the Worker's private snapshot in both Railway and Actions. Keep Worker admin, GitHub App, Railway and PayPal secrets out of the site build. Use HTTPS origins without paths, query parameters or trailing slashes.
6. Create a GitHub Actions [environment](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) named `sponsorships`. Allow only `main` deployments and configure the secrets below. Configure the **variables at repository level** because job conditions and read-only CI need them before an environment starts. Set `SPONSOR_WORKER_URL` last to enable automation. Subscribe an operator to workflow failure notifications.

### Repository variables

| Variable | Value |
| --- | --- |
| `SPONSOR_WORKER_URL` | HTTPS origin of the matching Worker |
| `SPONSOR_APP_CLIENT_ID` | GitHub App client ID |
| `SPONSOR_APP_LOGIN` | Exact bot login, such as `your-review-app[bot]` |
| `SPONSOR_DISPATCH_LOGIN` | GitHub login of the Worker's dispatch token owner |
| `SPONSOR_MAINTAINERS` | Comma-separated human GitHub logins, without `@`, allowed to edit records, decide reviews and run manual recovery |
| `RAILWAY_SERVICE_ID`, `RAILWAY_ENVIRONMENT_ID` | IDs for the connected static site and its target environment |
| `SITE_ORIGIN` | Canonical HTTPS site origin. **Set explicitly for sandbox**. Defaults to `https://freeapilist.dev` |

### Environment secrets

| Secret | Value |
| --- | --- |
| `SPONSOR_APP_PRIVATE_KEY` | Entire App PEM, including the header and footer |
| `ADMIN_TOKEN` | Worker admin bearer token for reading placements, submitting decisions and reconciling |
| `SNAPSHOT_TOKEN` | Separate read-only Worker bearer token, also configured in Railway |
| `RAILWAY_TOKEN` | A [Railway project token](https://docs.railway.com/integrations/api) scoped to this project and environment |

## Operate the queue

- A verified paid hold opens a single app PR on `sponsor/<public UUID>`. Check its API slug, reviewed HTTPS destination, category, tier, copy and start date. Verify that the diff adds only that booking. Keep the generated public key intact. Resolve concurrent additions by retaining the existing records and the one new placement. Obtain fresh code owner review after resolving conflicts.
- An allowlisted maintainer **merges to approve** or **closes without merging to reject**. Use a merge commit or squash merge. Rejection instructs the Worker to cancel billing and refund the booking. Avoid auto-merge, merge queues and cleanup bots for these PRs because the closing actor must be an authorized maintainer. A closed review stays closed on dispatch retries.
- The [closed PR job](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request_target) reads only trusted branch code. It checks the App, repository, head revision, files and public record through GitHub's API. Approval requires the merged placement to match the Worker record. The job never checks out a PR head with credentials. Billing state changes trigger a new build.
- Paid entries have `house: false`. Merge a new subscription exactly as generated. Adding an `until` date would hide a placement without stopping its billing and prevents initial approval. The Worker controls paid coverage, including renewed months. For separately scheduled records, `until` includes that UTC date. Retain expired approvals for the review record. Use fresh review for new creative or a changed destination. An approval alone cannot publish unpaid inventory.

## Verify and recover

For a test without production credentials, select **Actions → Sponsorships → Run workflow**, choose `main` and check **Run tests with simulated bookings only**. The equivalent command is

```sh
gh workflow run sponsors.yml --ref main -f verify_only=true
```

Only `self-test` should run. It uses simulated GitHub, Worker, PayPal and Railway responses and has no access to the `sponsorships` environment. It covers provisioning, webhook verification, delayed payment cleanup, review decisions and publication checks. Use the [separate sandbox](#provision-a-sandbox-first) to verify real service connections.

The daily [schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) runs at **00:15 UTC**. It requests Worker reconciliation and rebuilds even when Git is unchanged. GitHub can delay or drop scheduled runs, and may disable schedules in inactive public repositories. Monitor the last successful run. To run **live reconciliation** immediately, choose **Actions → Sponsorships → Run workflow**, select `main`, leave the test option unchecked and leave the key blank.

For each rebuild, Actions checks that the current `main` SHA passed its [push workflow](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow), asks Railway to [build that exact commit](https://docs.railway.com/integrations/api/manage-services), and polls the returned [deployment ID](https://docs.railway.com/integrations/api/manage-deployments). It compares `/api/v1/sponsorships.json` against a fresh private snapshot joined with the approved catalog. All three available counts, the sorted paid keys and checkout status must agree. A mismatch after retries fails the run. The audit also fails if an active paid booking has no visible placement, including after an editorial cutoff. Investigate the billing status promptly.

| Symptom | Recovery |
| --- | --- |
| Paid hold with no PR | Check Worker delivery, the dispatch login, App permissions and failed runs. Run the manual workflow with only the public placement UUID to recover a missing PR. If a partial branch differs from the expected single change, inspect it privately before removing the orphan and retrying. |
| Review job failed after merge or rejection | Fix the cause and rerun the original decision job. Identical decisions are idempotent. Investigate conflicting decisions privately. A rebuild cannot substitute for approval. |
| Main advanced, CI failed or Railway did not publish | Fix CI or service configuration and reconcile again from current `main`. Check Railway build logs and cache rules on the public JSON path. Never mark a booking live solely because a merge succeeded. |
| Snapshot or reconciliation failed | The site can still build without paid entries, with checkout paused. Check Worker health, matching read tokens, and private refund and payment status. Reconcile after recovery. |
| Checkout must stop | Disable checkout on the Worker and reconcile to refresh the static site. Keep billing updates, reconciliation and existing paid coverage running. |

Before live activation, exercise all tiers, a rejection and refund, a renewal without a Git change, duplicate dispatches, a failed deployment and recovery, and a snapshot outage. Confirm that test data and billing credentials never appear in the public artifact or workflow logs.
