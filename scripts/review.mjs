// Run this file and review-policy.mjs from the trusted base. Read proposed content as
// Git blobs only. No PR modules, dependency installation, checked-out paths or network.
import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { isDeepStrictEqual as equal } from "node:util"
import { isEndpoint, isEvidenceUrl, isPublicText } from "./review-policy.mjs"

const listing = /^data\/apis\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/
const docs = /^(?:(?:README|CONTRIBUTING|SECURITY)|docs\/[\w/-]+)\.md$/
const sponsors = "data/sponsors.json"
const sha = /^[a-f0-9]{40}$/
const fields = [
  "slug",
  "name",
  "provider",
  "category",
  "auth",
  "commercial",
  "quota",
  "allowance",
  "terms",
  "reviewed",
  "docs",
  "source",
  "endpoints",
  "description",
  "summary",
  "tags",
]

function git(args, input) {
  return execFileSync("git", args, {
    input,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  })
}

// Compare both trees directly. Renames always count as a removal plus an addition.
function tree(ref) {
  const files = new Map()
  for (const entry of git(["ls-tree", "-rz", ref]).toString().split("\0")) {
    if (!entry) continue
    const tab = entry.indexOf("\t")
    const path = entry.slice(tab + 1)
    if (path.includes("\ufffd")) throw Error()
    files.set(path, entry.slice(0, tab))
  }
  return files
}

function blobs(objects) {
  const ids = [...objects].map((value) => value.split(" ")[2])
  if (!ids.length) return new Map()
  const data = git(["cat-file", "--batch"], ids.join("\n") + "\n")
  const values = new Map()
  let offset = 0
  for (const object of objects) {
    const start = data.indexOf(10, offset) + 1
    const [id, type, size] = data.toString("utf8", offset, start - 1).split(" ")
    if (!start || type !== "blob" || !object.endsWith(id)) throw Error()
    const end = start + Number(size)
    try {
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(start, end))
      values.set(object, JSON.parse(raw))
    } catch {
      values.set(object, null)
    }
    offset = end + 1
  }
  return values
}

export function exceedsRemovalLimit(removed, original) {
  return removed > 5 || removed * 100 > original
}

function isMaintainerRemoval(env, onlyDeletes) {
  if (!onlyDeletes || env.GITHUB_EVENT_NAME !== "pull_request" || !env.GITHUB_EVENT_PATH)
    return false
  const { pull_request: pr } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"))
  return Boolean(
    env.GITHUB_REPOSITORY &&
    pr?.user?.type === "User" &&
    pr.user.login === "freeapilist" &&
    pr.base?.ref === "main" &&
    pr.base.sha === env.BASE &&
    pr.base.repo?.full_name === env.GITHUB_REPOSITORY &&
    pr.head?.repo?.full_name === env.GITHUB_REPOSITORY,
  )
}

// The build still runs the full Zod schema. Validate displayable data before any
// value from a submission reaches the summary or the advisory check.
function problem(row, path) {
  if (!row || typeof row !== "object" || Object.keys(row).some((k) => !fields.includes(k)))
    return "Invalid JSON or unexpected fields"
  if (typeof row.slug !== "string" || path !== "data/apis/" + row.slug + ".json")
    return "The filename must match the slug"
  if (!isEvidenceUrl(row.docs) || !isEvidenceUrl(row.source))
    return "Use public HTTPS evidence without credentials, referral codes or tracking parameters"
  if (!Array.isArray(row.endpoints) || !row.endpoints.length || !row.endpoints.every(isEndpoint))
    return "Use documented HTTP methods and paths without queries or credentials"
  if (!Array.isArray(row.tags) || row.tags.length < 2 || !row.tags.every(isPublicText))
    return "Include two or more public tags"
  for (const key of fields) {
    if (["tags", "endpoints", "quota"].includes(key)) continue
    if (["summary", "allowance"].includes(key) && !Object.hasOwn(row, key)) continue
    if (!isPublicText(row[key]) || !row[key].trim()) return "Missing or unsafe text in " + key
  }
  const q = row.quota
  if (
    q !== null &&
    (!Number.isSafeInteger(q?.limit) ||
      q.limit < 1 ||
      !isPublicText(q.period) ||
      Object.keys(q).length !== 2)
  )
    return "Invalid quota"
  const date = new Date(row.reviewed + "T00:00:00Z")
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== row.reviewed ||
    row.reviewed > new Date().toISOString().slice(0, 10)
  )
    return "Use a valid review date no later than today"
}

function normalize(text) {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

function duplicateKey(row) {
  return normalize(row.provider + " " + row.name)
}

function docsPage(row) {
  const url = new URL(row.docs)
  return url.origin + url.pathname.replace(/\/+$/, "")
}

function isOperation(row) {
  const path = decodeURIComponent(new URL(row.docs).pathname).replace(/\/+$/, "").split("/")
  return row.endpoints.some((endpoint) => {
    const template = endpoint.split(" ")[1].replace(/\/+$/, "").split("/")
    return (
      template.length === path.length &&
      template.every((part, i) => part === path[i] || /[{:*]/.test(part))
    )
  })
}

// Inline code prevents submitted copy from creating links, images or GitHub mentions.
// Failures use fixed messages and never print the invalid field, parser error or Git stderr.
function display(value) {
  if (value === undefined) return "—"
  const text = typeof value === "string" ? value : JSON.stringify(value)
  const safe = text
    .replaceAll("`", "′")
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .replaceAll("|", "¦")
  return "`" + (safe.length > 500 ? safe.slice(0, 499) + "…" : safe) + "`"
}

function details(slug, before, after, warnings, redacted) {
  const row = after || before
  const action = !after ? "Removed" : before || redacted ? "Updated" : "Added"
  const lines = ["### " + action + " " + slug]
  for (const message of warnings) lines.push("- **Review** " + message)
  if (!row) return lines.join("\n")
  for (const key of ["docs", "source"]) {
    lines.push(
      "- " +
        key +
        " " +
        display(row[key]) +
        " (domain " +
        display(new URL(row[key]).hostname) +
        ")",
    )
  }
  lines.push("", "| Field | Before | After |", "| --- | --- | --- |")
  for (const key of fields) {
    if (!equal(before?.[key], after?.[key]))
      lines.push("| " + key + " | " + display(before?.[key]) + " | " + display(after?.[key]) + " |")
  }
  return lines.join("\n")
}

function review(env) {
  const head = env.HEAD || "HEAD"
  if (!sha.test(env.BASE) || (head !== "HEAD" && !sha.test(head))) throw Error()
  const base = tree(env.BASE)
  const next = tree(head)
  const paths = [...new Set([...base.keys(), ...next.keys()])].filter(
    (p) => base.get(p) !== next.get(p),
  )
  const changes = paths.filter((p) => listing.test(p))
  const removed = changes.filter((p) => !next.has(p)).length
  const added = changes.filter((p) => !base.has(p)).length
  const original = [...base.keys()].filter((p) => listing.test(p)).length
  const regular =
    paths.length > 0 &&
    paths.every((p) =>
      [base.get(p), next.get(p)].every((id) => !id || id.startsWith("100644 blob ")),
    )
  const kind = !regular
    ? "full"
    : changes.length === paths.length
      ? "catalog"
      : paths.every((p) => docs.test(p))
        ? "docs"
        : "full"
  const failures = new Set()
  const warnings = []
  const reports = []
  const urls = new Set()
  if (exceedsRemovalLimit(removed, original)) {
    if (isMaintainerRemoval(env, removed === paths.length))
      warnings.push(
        "Dedicated maintainer removal. Verify retirement evidence for every deleted listing.",
      )
    else
      failures.add(
        "Removing more than five listings or 1% of the base catalog requires a dedicated, same-repository maintainer deletion PR.",
      )
  }

  const objects = new Set()
  for (const [path, id] of next) {
    if (path !== "data" && !path.startsWith("data/")) continue
    if (!id.startsWith("100644 blob ")) {
      failures.add(
        "Only regular, non-executable files are allowed under data. Remove symlinks and submodules.",
      )
      continue
    }
    if ((path === "data/apis" || path.startsWith("data/apis/")) && !listing.test(path))
      failures.add("Use data/apis/<slug>.json with a lowercase, hyphen-separated slug.")
    if (listing.test(path) || path === sponsors) objects.add(id)
  }
  for (const path of [...changes, sponsors]) {
    if (base.has(path)) objects.add(base.get(path))
  }
  const json = blobs(objects)
  const promoted = new Set()
  for (const revision of [base, next]) {
    if (!revision.has(sponsors)) continue
    const placements = json.get(revision.get(sponsors))?.placements
    if (!Array.isArray(placements))
      failures.add("Cannot identify promoted listings. Check data/sponsors.json.")
    else for (const placement of placements) promoted.add(placement?.slug)
  }
  const catalog = new Map()
  const identities = new Map()
  const candidates = new Map()
  for (const [path, id] of next) {
    if (!listing.test(path)) continue
    const row = json.get(id)
    const error = problem(row, path)
    if (error) {
      const slug = listing.exec(path)[1]
      failures.add(error + (isPublicText(slug) ? " in " + display(slug) : ""))
      continue
    }
    const key = duplicateKey(row)
    if (identities.has(key))
      failures.add(
        "Duplicate provider and product " +
          display(row.slug) +
          " and " +
          display(identities.get(key)),
      )
    identities.set(key, row.slug)
    catalog.set(path, row)
    for (const group of ["name:" + normalize(row.name), "docs:" + docsPage(row)]) {
      if (!candidates.has(group)) candidates.set(group, [])
      candidates.get(group).push(row.slug)
    }
  }

  // Retain the priority list even when the per-listing details need to be capped.
  const promotions = []
  const removals = []
  const redactions = []
  for (const path of changes) {
    const slug = listing.exec(path)[1]
    const label = isPublicText(slug) ? display(slug) : "(redacted)"
    if (promoted.has(slug)) promotions.push(label)
    if (!next.has(path)) removals.push(label)
    const previous = json.get(base.get(path))
    const after = catalog.get(path)
    if (next.has(path) && !after) continue
    // An old policy violation must be removable. Never pass any of its fields to the report.
    const redacted = base.has(path) && Boolean(problem(previous, path))
    const before = redacted ? undefined : previous
    const notes = []
    if (redacted) {
      redactions.push(label)
      notes.push("Previous values withheld because the old listing failed validation.")
    }
    if (promoted.has(slug))
      notes.push("Promoted listing. Verify its destination, copy and sponsorship approval.")
    if (!after) notes.push("Confirm retirement evidence and check for broken references.")
    if (after) {
      if (previous?.docs !== after.docs && !isOperation(after)) urls.add(after.docs)
      if (before) {
        for (const field of ["docs", "source"]) {
          const oldHost = new URL(before[field]).hostname
          const newHost = new URL(after[field]).hostname
          if (oldHost !== newHost)
            notes.push(
              field + " domain changed from " + display(oldHost) + " to " + display(newHost),
            )
        }
      }
      if (new URL(after.docs).hostname !== new URL(after.source).hostname)
        notes.push("Confirm that both evidence domains belong to the provider.")
      if (
        /(?:\btrial\b|one[- ]time|paid plan|subscription|credit card|billing|overage|expires?\b)/i.test(
          after.terms,
        )
      )
        notes.push("Check pricing, recurring free access and billing restrictions.")
      if (
        before &&
        ["quota", "allowance", "terms", "commercial", "auth", "source"].some(
          (k) => !equal(before[k], after[k]),
        )
      )
        notes.push("Access terms changed. Recheck the pricing evidence and review date.")
      for (const group of ["name:" + normalize(after.name), "docs:" + docsPage(after)]) {
        const candidate = candidates.get(group).find((slug) => slug !== after.slug)
        if (!candidate) continue
        notes.push(
          "Possible duplicate of " + display(candidate) + ". Compare provider and endpoints.",
        )
        break
      }
    }
    if (notes.length) warnings.push(label + " needs review.")
    if (reports.length < 80) reports.push(details(label, before, after, notes, redacted))
  }

  const lines = [
    "## Catalog review",
    "Added " +
      added +
      " · Updated " +
      (changes.length - added - removed) +
      " · Removed " +
      removed +
      " · Total " +
      original +
      " → " +
      (original + added - removed),
    "Check scope **" +
      kind +
      "** · " +
      failures.size +
      " failures · " +
      warnings.length +
      " warnings",
  ]
  for (const [title, labels] of [
    ["Promoted listings changed", promotions],
    ["Removed listings", removals],
    ["Previous values withheld", redactions],
  ]) {
    if (!labels.length) continue
    const list = labels.join(", ")
    lines.push(
      "**" +
        title +
        "** " +
        (list.length > 180000 ? list.slice(0, 180000) + "… See the full diff." : list),
    )
  }
  for (const failure of [...failures].slice(0, 50)) lines.push("- **Blocked** " + failure)
  if (exceedsRemovalLimit(removed, original) && !failures.size) lines.push(warnings[0])
  if (changes.length)
    lines.push(
      "Confirm the official documentation, recurring free allowance and restrictions before merging.",
    )
  let summary = lines.join("\n\n") + "\n"
  let shown = 0
  for (const report of reports) {
    if (Buffer.byteLength(summary) + Buffer.byteLength(report) > 850000) break
    summary += "\n" + report + "\n"
    shown++
  }
  if (changes.length > shown) summary += "\nSome listings are omitted. Review the complete diff.\n"
  return { kind, summary, failed: failures.size > 0, urls: failures.size ? [] : [...urls] }
}

if (import.meta.main) {
  const env = process.env
  let result
  try {
    result = review(env)
  } catch {
    result = {
      kind: "full",
      urls: [],
      failed: true,
      summary:
        "## Catalog review\n\n**Blocked** Unable to read the trusted base and proposed Git trees safely. Check the revisions and file sizes.\n",
    }
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, "kind=" + result.kind + "\n")
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, result.summary)
  else console.log(result.summary)
  if (env.REVIEW_URLS) writeFileSync(env.REVIEW_URLS, JSON.stringify(result.urls) + "\n")
  if (result.failed) process.exitCode = 1
}
