import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test, { type TestContext } from "node:test"
import { exceedsRemovalLimit } from "../scripts/review.mjs"

const command = resolve("scripts/review.mjs")
const api = JSON.parse(readFileSync("data/apis/open-meteo.json", "utf8"))
const repo = { full_name: "freeapilist/freeapilist" }
const path = "data/apis/open-meteo.json"

// Build immutable fixture trees in a temporary repository. No commits or global Git settings.
function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "catalog-review-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" }
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim()
  git("init", "-q", "--template=")
  mkdirSync(join(cwd, "data/apis"), { recursive: true })
  const put = (name: string, value: unknown) =>
    writeFileSync(join(cwd, name), typeof value === "string" ? value : JSON.stringify(value))
  const tree = () => {
    git("add", "-A")
    return git("write-tree")
  }
  put(path, api)
  put("data/sponsors.json", { placements: [{ slug: api.slug }] })
  const base = tree()
  const pr = {
    user: { type: "User", login: "contributor" },
    base: { ref: "main", sha: base, repo },
    head: { repo },
  }
  function run(event = pr, revision = base) {
    const summary = join(cwd, ".git/summary")
    const output = join(cwd, ".git/output")
    const urls = join(cwd, ".git/urls")
    for (const file of [summary, output, urls]) writeFileSync(file, "")
    put(".git/event", { pull_request: event })
    const child = spawnSync(process.execPath, [command], {
      cwd,
      env: {
        ...env,
        BASE: revision,
        HEAD: tree(),
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: join(cwd, ".git/event"),
        GITHUB_REPOSITORY: repo.full_name,
        GITHUB_STEP_SUMMARY: summary,
        GITHUB_OUTPUT: output,
        REVIEW_URLS: urls,
      },
      encoding: "utf8",
    })
    assert.equal(child.stderr, "")
    assert.equal(child.stdout, "")
    return {
      status: child.status,
      summary: readFileSync(summary, "utf8"),
      output: readFileSync(output, "utf8"),
      urls: JSON.parse(readFileSync(urls, "utf8")),
    }
  }
  return { cwd, put, run, pr, tree }
}

test("only ordinary documentation or listing files receive a reduced check scope", (t) => {
  const { put, run } = fixture(t)
  put("README.md", "example")
  assert.equal(run().output, "kind=docs\n")
  put(path, { ...api, description: "New description" })
  assert.equal(run().output, "kind=full\n")
  put("entry.mjs", "throw Error()")
  assert.equal(run().output, "kind=full\n")
})

test("review summarizes evidence, terms, domains, promoted changes and possible duplicates", (t) => {
  const { put, run } = fixture(t)
  const docs = "https://docs.example.org/reference/"
  put(path, {
    ...api,
    docs,
    terms: "Check billing and overage costs.",
    description: "` | <img> @reader",
  })
  put("data/apis/alternative.json", { ...api, docs, slug: "alternative", provider: "Example" })
  const result = run()
  assert.equal(result.status, 0, result.summary)
  assert.equal(result.output, "kind=catalog\n")
  assert.deepEqual(result.urls, [docs])
  for (const expected of [
    "Added 1",
    "Updated 1",
    "Promoted listing",
    "Check pricing",
    "domain changed",
    "Possible duplicate",
    "Before | After",
    api.docs,
    docs,
    api.source,
  ])
    assert.ok(result.summary.includes(expected), expected)
  assert.doesNotMatch(result.summary, /<img>/)
})

test("only changed docs URLs go to the advisory job and endpoint templates are excluded", (t) => {
  const { put, run } = fixture(t)
  put(path, { ...api, source: "https://example.org/pricing" })
  assert.deepEqual(run().urls, [])
  put(path, { ...api, docs: "https://example.org/docs/today", endpoints: ["GET /docs/{day}"] })
  const result = run()
  assert.equal(result.status, 0, result.summary)
  assert.deepEqual(result.urls, [])
})

test("invalid JSON, duplicate products and unsafe values fail without echoing credentials", (t) => {
  const { put, run } = fixture(t)
  put(path, { ...api, source: "https://example.org/?api%5fkey=do-not-display" })
  const unsafe = run()
  assert.equal(unsafe.status, 1)
  assert.deepEqual(unsafe.urls, [])
  assert.match(unsafe.summary, /Blocked/)
  assert.doesNotMatch(unsafe.summary, /do-not-display/)
  put(path, '{"do-not-display":')
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.doesNotMatch(invalid.summary, /do-not-display/)
  put(path, api)
  put("data/apis/duplicate.json", { ...api, slug: "duplicate", name: "Open Meteo" })
  const duplicate = run()
  assert.equal(duplicate.status, 1)
  assert.match(duplicate.summary, /Duplicate provider and product/)
})

test("a symlink is never read as a catalog entry", (t) => {
  const { cwd, run } = fixture(t)
  symlinkSync("open-meteo.json", join(cwd, "data/apis/linked.json"))
  const result = run()
  assert.equal(result.status, 1)
  assert.match(result.summary, /symlinks/)
  assert.equal(result.output, "kind=full\n")
})

test("old unsafe values stay redacted while corrections and authorized removals pass", (t) => {
  const { cwd, put, pr, run, tree } = fixture(t)
  put(path, {
    ...api,
    name: "old-unpublished-name",
    source: "https://old.example.org/?api_key=old-unpublished-value",
    docs: "https://old.example.org/docs",
  })
  const base = tree()
  const event = { ...pr, base: { ...pr.base, sha: base } }
  put(path, api)
  const fixed = run(event, base)
  assert.equal(fixed.status, 0, fixed.summary)
  assert.match(fixed.summary, /### Updated/)
  assert.match(fixed.summary, /Previous values withheld/)
  assert.doesNotMatch(fixed.summary, /old-unpublished|old\.example/)
  assert.deepEqual(fixed.urls, [api.docs])
  put(path, { ...api, source: "https://example.org/?token=unsafe" })
  assert.equal(run(event, base).status, 1)
  rmSync(join(cwd, path))
  assert.equal(run(event, base).status, 1)
  const removed = run({ ...event, user: { type: "User", login: "freeapilist" } }, base)
  assert.equal(removed.status, 0, removed.summary)
  assert.match(removed.summary, /### Removed/)
  assert.match(removed.summary, /Previous values withheld/)
  assert.doesNotMatch(removed.summary, /old-unpublished|old\.example/)
  assert.deepEqual(removed.urls, [])
})

test("promotions and removals appear above the detail cap even in large changes", (t) => {
  const { cwd, put, run, tree } = fixture(t)
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...api,
    slug: "a-" + i,
    name: "Example " + i,
    docs: "https://example.org/docs/" + i,
  }))
  for (const row of rows) put("data/apis/" + row.slug + ".json", row)
  const base = tree()
  for (const row of rows)
    put("data/apis/" + row.slug + ".json", { ...row, description: "Updated description" })
  rmSync(join(cwd, path))
  const result = run(undefined, base)
  assert.equal(result.status, 0, result.summary.slice(0, 500))
  const top = result.summary.split("###")[0]
  assert.match(top, /Promoted listings changed.*open-meteo/)
  assert.match(top, /Removed listings.*open-meteo/)
  assert.match(result.summary, /Some listings are omitted/)
  assert.doesNotMatch(result.summary, /### Removed/)
})

test("removal limits apply independently and strictly above each threshold", () => {
  assert.equal(exceedsRemovalLimit(5, 500), false)
  assert.equal(exceedsRemovalLimit(6, 1570), true)
  assert.equal(exceedsRemovalLimit(1, 100), false)
  assert.equal(exceedsRemovalLimit(1, 99), true)
})

test("only a dedicated same-repository maintainer deletion receives the exception", (t) => {
  const { cwd, put, pr, run } = fixture(t)
  rmSync(join(cwd, path))
  const maintainer = { ...pr, user: { type: "User", login: "freeapilist" } }
  assert.equal(run().status, 1)
  const allowed = run(maintainer)
  assert.equal(allowed.status, 0, allowed.summary)
  assert.match(allowed.summary, /Removed 1/)
  assert.match(allowed.summary, /Dedicated maintainer removal/)
  assert.equal(run({ ...maintainer, head: { repo: { full_name: "other/fork" } } }).status, 1)
  assert.equal(run({ ...maintainer, base: { ...pr.base, ref: "dev" } }).status, 1)
  assert.equal(run(maintainer, "HEAD").status, 1)
  put("data/apis/renamed.json", { ...api, slug: "renamed" })
  assert.equal(run(maintainer).status, 1)
  rmSync(join(cwd, "data/apis/renamed.json"))
  put("README.md", "extra change")
  assert.equal(run(maintainer).status, 1)
})
