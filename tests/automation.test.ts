import { randomUUID } from "node:crypto"
import assert from "node:assert/strict"
import test from "node:test"
import { canEdit, allowedMaintainer, matchesReview } from "../scripts/sponsor-guard.mjs"
import {
  approvedEntry,
  decision,
  review,
  verifiedHead,
  deploy,
  verifyPublication,
  expectedInventory,
  run,
} from "../scripts/sponsor-automation.mjs"

const key = randomUUID()
const input = {
  key,
  docs: "https://open-meteo.com/en/docs",
  slug: "open-meteo",
  tier: "category",
  category: "weather",
  starts: "2026-12-11",
}
const approval = { ...input, house: false }
const settings = {
  GITHUB_REPOSITORY: "freeapilist/freeapilist",
  SPONSOR_MAINTAINERS: "team-a, team-b",
  SPONSOR_APP_LOGIN: "review-bot[bot]",
}
const sha = "4".repeat(40)
const pr = {
  number: 2,
  base: { ref: "main", repo: { full_name: settings.GITHUB_REPOSITORY } },
  head: { ref: "sponsor/" + key, repo: { full_name: settings.GITHUB_REPOSITORY }, sha },
  user: { type: "Bot", login: settings.SPONSOR_APP_LOGIN },
  state: "closed",
  merged: true,
  merge_commit_sha: "5".repeat(40),
  changed_files: 1,
}
const person = { ...pr, user: { type: "User", login: "contributor" } }

test("only named maintainers or the configured same-repository app can change approvals", () => {
  assert(!canEdit(person, settings))
  assert(!canEdit(person, {}))
  assert(allowedMaintainer("TEAM-B", settings))
  assert(canEdit({ ...person, user: { ...person.user, login: "team-a" } }, settings))
  assert(canEdit(pr, settings))
  assert(
    !matchesReview({ ...pr, head: { ...pr.head, repo: { full_name: "owner/fork" } } }, settings),
  )
  assert(!canEdit({ ...pr, user: { ...pr.user, type: "User" } }, settings))
  assert(!canEdit({ ...pr, head: { ...pr.head, ref: "sponsor/invalid" } }, settings))
  assert(!canEdit(pr, { ...settings, SPONSOR_APP_LOGIN: "" }))
})

test("worker input cannot publish unrelated fields, credentials, or a forged house promotion", () => {
  assert.deepEqual(approvedEntry(input, key), approval)
  for (const delta of [
    { key: "different" },
    { house: true },
    { email: "private@example.org" },
    { tier: "express" },
    { category: "" },
    { tagline: "a".repeat(111) },
    { starts: "2026-02-30" },
  ])
    assert.throws(() => approvedEntry({ ...input, ...delta }, key))
})

test("a repeated dispatch cannot reopen an existing review or write to main", async () => {
  const writes: string[] = []
  const gh = async (path: string, method = "GET") => {
    if (method !== "GET") writes.push(path)
    if (path.startsWith("pulls?")) return [pr]
    throw Error(path)
  }
  await review(key, settings, gh, async () => {
    throw Error("unnecessary worker call")
  })
  assert.deepEqual(writes, [])
})

test("a decision requires the trusted app, maintainer, correct merged contents and an identical public record", async () => {
  const events: unknown[] = []
  const worker = async (path: string, body: unknown) => {
    if (path.startsWith("/placement/")) return input
    events.push([path, body])
  }
  const event = { pull_request: pr, sender: { login: "team-b" } }
  const get =
    (record: unknown, merged = true) =>
    async (path: string) => {
      if (path === "pulls/2") return { ...pr, merged }
      if (path === "git/commits/" + pr.merge_commit_sha)
        return { parents: [{ sha: "6".repeat(40) }] }
      if (path === "contents/data/sponsors.json?ref=" + "6".repeat(40))
        return { content: Buffer.from(JSON.stringify({ placements: [] })).toString("base64") }
      if (path === "pulls/2/files") return [{ filename: "data/sponsors.json", status: "modified" }]
      if (path.startsWith("contents/data/sponsors.json?ref=")) {
        assert.equal(path.split("ref=")[1], merged ? pr.merge_commit_sha : sha)
        return { content: Buffer.from(JSON.stringify({ placements: [record] })).toString("base64") }
      }
      throw Error(path)
    }
  await assert.rejects(
    decision({ ...event, sender: { login: "x" } }, settings, get(approval), worker),
  )
  await assert.rejects(decision(event, settings, get({ ...approval, slug: "wrong" }), worker))
  await assert.rejects(
    decision(event, settings, get({ ...approval, docs: "https://example.com/" }), worker),
  )
  await assert.rejects(decision(event, settings, get({ ...approval, until: "2027-01-01" }), worker))
  await assert.rejects(
    decision({ ...event, pull_request: person }, settings, get(approval), worker),
  )
  assert.equal(events.length, 0)
  await decision(event, settings, get(approval), worker)
  await decision(
    { ...event, pull_request: { ...pr, merged: false } },
    settings,
    get(approval, false),
    worker,
  )
  assert.deepEqual(events, [
    ["/decision/" + key, { approved: true }],
    ["/decision/" + key, { approved: false }],
  ])
})

test("a deployment must match both the current default branch and a successful push verification", async () => {
  const verified =
    (head = sha, conclusion = "success") =>
    async (path: string) =>
      path.startsWith("git/ref/")
        ? { object: { sha: head } }
        : { workflow_runs: [{ head_sha: sha, head_branch: "main", event: "push", conclusion }] }
  await verifiedHead(sha, verified(), 1)
  await assert.rejects(verifiedHead(sha, verified("a".repeat(40)), 1))
  await assert.rejects(verifiedHead(sha, verified(sha, "failure"), 1))
  const graph = async (query: string, variables: Record<string, string>) => {
    if (query.includes("serviceInstanceDeployV2")) {
      assert.deepEqual(variables, { serviceId: "svc", environmentId: "env", commitSha: sha })
      return { serviceInstanceDeployV2: "deploy-1" }
    }
    assert.equal(variables.id, "deploy-1")
    return { deployment: { status: "SUCCESS" } }
  }
  await deploy(sha, { RAILWAY_SERVICE_ID: "svc", RAILWAY_ENVIRONMENT_ID: "env" }, graph, 1)
})

test("the app creates one review branch with only public, renewable placement data", async () => {
  const writes: string[] = []
  const gh = async (
    path: string,
    method = "GET",
    body?: {
      tree?: { path: string; content: string }[]
      ref?: string
      base?: string
      head?: string
    },
  ) => {
    if (method !== "GET") writes.push(path)
    if (path.startsWith("pulls?") || path.startsWith("git/matching-refs/")) return []
    if (path === "git/ref/heads/main") return { object: { sha } }
    if (path === "contents/data/sponsors.json?ref=" + sha)
      return { content: Buffer.from('{"placements":[]}').toString("base64") }
    if (path === "git/commits/" + sha) return { tree: { sha } }
    if (path === "git/trees") {
      assert.equal(body?.tree?.length, 1)
      assert.equal(body?.tree?.[0].path, "data/sponsors.json")
      assert.deepEqual(JSON.parse(body!.tree![0].content), { placements: [approval] })
      return { sha }
    }
    if (path === "git/commits") return { sha }
    if (path === "git/refs") return assert.equal(body?.ref, "refs/heads/sponsor/" + key)
    if (path === "pulls") {
      assert.equal(body?.base, "main")
      assert.equal(body?.head, "sponsor/" + key)
      return
    }
    throw Error(path)
  }
  const worker = async (path: string) =>
    path === "/snapshot"
      ? {
          bookings: [{ ...input, until: "2027-01-10", status: "pending", renewing: true }],
          checkoutEnabled: true,
        }
      : input
  await review(key, settings, gh, worker)
  assert.deepEqual(writes, ["git/trees", "git/commits", "git/refs", "pulls"])
})

test("a stale review event cannot generate a PR for a refunded booking", async () => {
  const gh = async (path: string) => {
    assert(path.startsWith("pulls?"))
    return []
  }
  await review(key, settings, gh, async (path: string) =>
    path === "/snapshot" ? { bookings: [], checkoutEnabled: true } : input,
  )
})

test("a deployment fails verification on provider error or any stale public state", async () => {
  const settings = { RAILWAY_SERVICE_ID: "service", RAILWAY_ENVIRONMENT_ID: "env" }
  const graph = async (query: string) =>
    query.includes("serviceInstanceDeployV2")
      ? { serviceInstanceDeployV2: "deploy-2" }
      : { deployment: { status: "FAILED" } }
  await assert.rejects(deploy(sha, settings, graph, 1), /deployment failed/)
  const inventory = {
    available: { category: 12, featured: 2, sidebar: 1 },
    published: [key],
    checkoutEnabled: true,
  }
  await verifyPublication(inventory, async () => structuredClone(inventory), 1)
  for (const delta of [
    { published: [] },
    { available: { ...inventory.available, sidebar: 0 } },
    { checkoutEnabled: false },
  ]) {
    await assert.rejects(
      verifyPublication(inventory, async () => ({ ...inventory, ...delta }), 1),
      /differ/,
    )
  }
})

test("a matching static page still fails the audit if editorial data lost a live paid booking", () => {
  const snapshot = {
    bookings: [{ ...input, until: "2027-01-01", status: "active", renewing: true }],
    checkoutEnabled: true,
  }
  const today = "2026-12-15"
  assert.throws(() => expectedInventory({ placements: [] }, snapshot, today), /editorial approval/)
  assert.throws(
    () => expectedInventory({ placements: [{ ...approval, tagline: "changed" }] }, snapshot, today),
    /editorial approval/,
  )
  assert.deepEqual(expectedInventory({ placements: [approval] }, snapshot, today).published, [key])
  assert.throws(
    () =>
      expectedInventory({ placements: [{ ...approval, until: "2026-12-13" }] }, snapshot, today),
    /editorial approval/,
  )
})

test("scheduled recovery uses a scoped credential per endpoint and checks production anonymously", async (t) => {
  const snapshot = { bookings: [], checkoutEnabled: false }
  const expected = expectedInventory({ placements: [] }, snapshot)
  const env = {
    ...settings,
    GITHUB_EVENT_NAME: "schedule",
    GITHUB_TOKEN: "github-fixture",
    GITHUB_SHA: sha,
    ADMIN_TOKEN: "admin-fixture",
    SNAPSHOT_TOKEN: "snapshot-fixture",
    SPONSOR_WORKER_URL: "https://worker.example.org",
    SITE_ORIGIN: "https://site.example.org",
    RAILWAY_SERVICE_ID: "service",
    RAILWAY_ENVIRONMENT_ID: "env",
    RAILWAY_TOKEN: "railway-fixture",
  }
  const credentials: string[][] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { pathname, hostname } = new URL(url)
    const headers = new Headers(init.headers)
    credentials.push([
      hostname,
      headers.get("Authorization") || "",
      headers.get("Project-Access-Token") || "",
    ])
    assert.equal(init.redirect, "error")
    if (pathname === "/reconcile") return Response.json({ ok: true })
    if (pathname.endsWith("/ci.yml/runs"))
      return Response.json({
        workflow_runs: [
          { event: "push", head_branch: "main", head_sha: sha, conclusion: "success" },
        ],
      })
    if (pathname.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha } })
    if (pathname === "/graphql/v2")
      return Response.json({
        data: String(init.body).includes("serviceInstanceDeployV2")
          ? { serviceInstanceDeployV2: "deploy-3" }
          : { deployment: { status: "SUCCESS" } },
      })
    if (pathname === "/snapshot")
      return Response.json({
        ...snapshot,
        siteOrigin: env.SITE_ORIGIN,
        paypalEnvironment: "sandbox",
      })
    if (pathname === "/api/v1/sponsorships.json") return Response.json(expected)
    throw Error("Unexpected request")
  })
  await run("rebuild", env, {})
  assert.deepEqual(credentials, [
    ["worker.example.org", "Bearer admin-fixture", ""],
    ["api.github.com", "Bearer github-fixture", ""],
    ["api.github.com", "Bearer github-fixture", ""],
    ["backboard.railway.com", "", "railway-fixture"],
    ["backboard.railway.com", "", "railway-fixture"],
    ["worker.example.org", "Bearer snapshot-fixture", ""],
    ["site.example.org", "", ""],
  ])
})
