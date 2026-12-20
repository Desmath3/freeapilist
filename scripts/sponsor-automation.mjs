// These functions run only from a checkout of the protected default branch.
// Pull request data is read through GitHub's API. Never execute a review branch.
import { readFileSync, readdirSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual as equal } from "node:util"
import {
  publicPlacement,
  publicInventory,
  resolveSponsors,
  snapshotForSite,
  workerOrigin,
  offline,
} from "../src/lib/sponsor-inventory.ts"
import { allowedMaintainer, matchesReview, validKey } from "./sponsor-guard.mjs"
import project from "../src/lib/project.json" with { type: "json" }

const file = "data/sponsors.json"
const json = (path) => JSON.parse(readFileSync(path, "utf8"))
const catalog = () =>
  readdirSync("data/apis")
    .filter((name) => name.endsWith(".json"))
    .map((name) => json("data/apis/" + name))

// Only fixed messages from this class are allowed in Actions logs.
class Failure extends Error {}
function check(ok, message) {
  if (!ok) throw new Failure(message)
}

function requireSha(sha) {
  check(/^[0-9a-f]{40}$/.test(sha), "Missing or invalid Git revision.")
  return sha
}

export function approvedEntry(input, key) {
  const parsed = publicPlacement.safeParse(input)
  check(
    validKey(key) &&
      parsed.success &&
      parsed.data.key === key &&
      (parsed.data.tier === "category") === Boolean(parsed.data.category),
    "Invalid public placement.",
  )
  return { ...parsed.data, house: false }
}

async function atRevision(gh, sha) {
  const source = await gh("contents/" + file + "?ref=" + requireSha(sha))
  return JSON.parse(Buffer.from(source.content, "base64").toString())
}

function onlyApproval(files) {
  return files?.length === 1 && files[0].filename === file && files[0].status === "modified"
}

export async function review(key, settings, gh, worker) {
  check(validKey(key), "Invalid placement key.")
  const branch = "sponsor/" + key
  const owner = settings.GITHUB_REPOSITORY.split("/")[0]
  const prs = await gh("pulls?state=all&base=main&head=" + encodeURIComponent(owner + ":" + branch))
  if (prs.length) {
    check(
      prs.every((pr) => matchesReview(pr, settings) && pr.head.ref === branch),
      "Unexpected review branch owner.",
    )
    return // Includes a rejected review. A replay must never reopen it.
  }

  const entry = approvedEntry(await worker("/placement/" + key), key)
  const snapshot = await worker("/snapshot")
  if (!snapshot.bookings.some((b) => b.key === key && b.status === "pending")) return
  const base = requireSha((await gh("git/ref/heads/main")).object.sha)
  const before = await atRevision(gh, base)
  check(
    !before.placements.some((p) => p.key === key),
    "Placement already recorded. Check the original review.",
  )
  const after = { placements: [...before.placements, entry] }
  resolveSponsors(catalog(), after, snapshot)
  const refs = await gh("git/matching-refs/heads/" + branch)
  const existing = refs.find((r) => r.ref === "refs/heads/" + branch)
  if (existing) {
    // A run may have stopped after publishing its commit, before the PR was opened.
    const head = requireSha(existing.object.sha)
    const diff = await gh("compare/" + base + "..." + head)
    check(
      onlyApproval(diff.files) && equal(await atRevision(gh, head), after),
      "Unrecognized existing review branch. Check the diff before retrying.",
    )
  } else {
    const parent = await gh("git/commits/" + base)
    const tree = await gh("git/trees", "POST", {
      base_tree: parent.tree.sha,
      tree: [
        {
          path: file,
          mode: "100644",
          type: "blob",
          content: JSON.stringify(after, null, 2) + "\n",
        },
      ],
    })
    const commit = await gh("git/commits", "POST", {
      message: "Review " + entry.slug + " sponsorship",
      tree: tree.sha,
      parents: [base],
    })
    await gh("git/refs", "POST", { ref: "refs/heads/" + branch, sha: requireSha(commit.sha) })
  }
  await gh("pulls", "POST", {
    head: branch,
    base: "main",
    title: "Review " + entry.tier + " sponsorship for " + entry.slug,
    body: "Check the reviewed API, destination, category, and copy in the diff. Merge to approve. Closing without merging rejects this booking and initiates a full refund.",
    maintainer_can_modify: false,
  })
}

export async function decision(event, settings, gh, worker) {
  const received = event.pull_request
  check(
    matchesReview(received, settings) && allowedMaintainer(event.sender?.login, settings),
    "Expected the sponsorship app and an authorized maintainer.",
  )
  const path = "pulls/" + received.number
  const pr = await gh(path)
  check(
    matchesReview(pr, settings) &&
      pr.state === "closed" &&
      pr.head.sha === received.head.sha &&
      pr.head.ref === received.head.ref &&
      typeof pr.merged === "boolean" &&
      pr.merged === received.merged &&
      pr.changed_files === 1 &&
      onlyApproval(await gh(path + "/files")),
    "The review changed or contains unexpected files.",
  )
  const key = pr.head.ref.slice("sponsor/".length)
  const expected = approvedEntry(await worker("/placement/" + key), key)
  const data = await atRevision(gh, pr.merged ? pr.merge_commit_sha : pr.head.sha)
  const matches = data.placements.filter((p) => p.key === key)
  check(matches.length === 1, "Missing or duplicate reviewed placement.")
  // A fixed end date on a new recurring booking could hide the ad while billing continues.
  check(equal(matches[0], expected), "The reviewed placement does not match the booking.")
  if (pr.merged) {
    resolveSponsors(catalog(), data, offline)
    const commit = await gh("git/commits/" + pr.merge_commit_sha)
    const previous = await atRevision(gh, commit.parents[0].sha)
    check(
      equal(previous, { placements: data.placements.filter((p) => p.key !== key) }),
      "The merge changed unrelated sponsorship records.",
    )
  }
  await worker("/decision/" + key, { approved: pr.merged })
}

async function poll(attempts, interval, operation, timeout) {
  for (let n = 0; n < attempts; n++) {
    if (n) await delay(interval)
    if (await operation()) return
  }
  throw new Failure(timeout)
}

export async function verifiedHead(sha, gh, attempts = 85) {
  requireSha(sha)
  await poll(
    attempts,
    15000,
    async () => {
      const { workflow_runs } = await gh(
        "actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + sha + "&per_page=1",
      )
      const run = workflow_runs[0]
      check(
        (await gh("git/ref/heads/main")).object.sha === sha,
        "The default branch advanced. Reconcile from current main.",
      )
      if (!run?.conclusion) return false
      check(
        run.head_sha === sha &&
          run.head_branch === "main" &&
          run.event === "push" &&
          run.conclusion === "success",
        "The default branch did not pass verification.",
      )
      return true
    },
    "Timed out waiting for Directory checks.",
  )
}

export async function deploy(sha, settings, graph, attempts = 60) {
  const { serviceInstanceDeployV2: id } = await graph(
    `mutation Deploy($serviceId:String!, $environmentId:String!, $commitSha:String!) {
      serviceInstanceDeployV2(serviceId:$serviceId,environmentId:$environmentId,commitSha:$commitSha)
    }`,
    {
      serviceId: settings.RAILWAY_SERVICE_ID,
      environmentId: settings.RAILWAY_ENVIRONMENT_ID,
      commitSha: requireSha(sha),
    },
  )
  check(id, "Railway did not return a deployment ID.")
  await poll(
    attempts,
    15000,
    async () => {
      const { deployment } = await graph(
        "query Deployment($id:String!) {deployment(id:$id) {status}}",
        { id },
      )
      check(
        !["FAILED", "CRASHED", "REMOVED", "SKIPPED", "CANCELED"].includes(deployment?.status),
        "Railway deployment failed. Inspect its status before retrying.",
      )
      return deployment?.status === "SUCCESS"
    },
    "Timed out waiting for Railway.",
  )
}

export async function verifyPublication(expected, read, attempts = 12) {
  await poll(
    attempts,
    10000,
    async () => {
      try {
        return equal(await read(), expected)
      } catch {
        return false
      }
    },
    "Published availability, checkout status or paid placements differ. Reconcile again.",
  )
}

async function request(url, headers = {}, method = "GET", body) {
  const response = await fetch(url, {
    method,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  check(response.ok, "Provider request failed (HTTP " + response.status + ").")
  const raw = await response.text()
  return raw ? JSON.parse(raw) : null
}

export function expectedInventory(
  approvals,
  snapshot,
  today = new Date().toISOString().slice(0, 10),
) {
  const expected = publicInventory(resolveSponsors(catalog(), approvals, snapshot, today))
  // A missing approval or edited tagline could otherwise disappear from both sides
  // of the static comparison while the publisher is still being billed.
  for (const booking of snapshot.bookings) {
    if (booking.status !== "active" || booking.starts > today || booking.until < today) continue
    check(
      expected.published.includes(booking.key),
      "An active booking lacks matching editorial approval.",
    )
  }
  return expected
}

export async function run(mode, env, event = json(env.GITHUB_EVENT_PATH)) {
  const origin = workerOrigin(env.SPONSOR_WORKER_URL)
  check(origin.startsWith("https://") && env.GITHUB_TOKEN, "Check Worker and GitHub configuration.")
  const gh = (path, method, body) =>
    request(
      "https://api.github.com/repos/" + env.GITHUB_REPOSITORY + "/" + path,
      { Authorization: "Bearer " + env.GITHUB_TOKEN, Accept: "application/vnd.github+json" },
      method,
      body,
    )
  const worker = async (path, body) => {
    const token = path === "/snapshot" ? env.SNAPSHOT_TOKEN : env.ADMIN_TOKEN
    check(token, "Missing Worker credential.")
    const result = await request(
      origin + path,
      { Authorization: "Bearer " + token },
      body === undefined ? "GET" : "POST",
      body,
    )
    return path === "/snapshot" ? snapshotForSite(result, env.SITE_ORIGIN || project.site) : result
  }
  if (env.GITHUB_EVENT_NAME === "workflow_dispatch") {
    check(
      allowedMaintainer(event.sender?.login, env),
      "Only designated maintainers can run reconciliation.",
    )
  }
  if (mode === "decision") return decision(event, env, gh, worker)
  if (mode === "review")
    return review(event.client_payload?.key || event.inputs?.key, env, gh, worker)
  check(
    mode === "rebuild" && env.RAILWAY_TOKEN && env.RAILWAY_SERVICE_ID && env.RAILWAY_ENVIRONMENT_ID,
    "Check Railway build configuration.",
  )
  const site = workerOrigin(env.SITE_ORIGIN || project.site)
  check(site.startsWith("https://"), "The public site must use HTTPS.")
  let reconciled = true
  if (env.GITHUB_EVENT_NAME !== "repository_dispatch") {
    // Even on a Worker outage, trigger the site's fail-closed build before alerting.
    try {
      await worker("/reconcile", {})
    } catch {
      reconciled = false
    }
  }
  const graph = async (query, variables) => {
    const response = await request(
      "https://backboard.railway.com/graphql/v2",
      { "Project-Access-Token": env.RAILWAY_TOKEN },
      "POST",
      { query, variables },
    )
    check(
      !response.errors?.length && response.data,
      "Railway API error. Check project and service access.",
    )
    return response.data
  }
  await verifiedHead(env.GITHUB_SHA, gh)
  await deploy(env.GITHUB_SHA, env, graph)
  const snapshot = await worker("/snapshot")
  const expected = expectedInventory(json(file), snapshot)
  await verifyPublication(expected, () =>
    request(site + "/api/v1/sponsorships.json?check=" + Date.now()),
  )
  check(reconciled, "Site rebuilt but reconciliation failed. Check Worker health and rerun.")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv[2], process.env).catch((error) => {
    console.error(
      error instanceof Failure
        ? error.message
        : "Sponsorship automation failed. Check configuration, inputs and provider health.",
    )
    process.exitCode = 1
  })
}
