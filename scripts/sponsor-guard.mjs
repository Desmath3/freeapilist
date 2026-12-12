// CI reads this file from the trusted base commit before it installs dependencies.
import { readFileSync } from "node:fs"

export const validKey = (key) =>
  typeof key === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key)

export function matchesReview(pr, settings) {
  const repo = settings.GITHUB_REPOSITORY
  return Boolean(
    repo &&
    settings.SPONSOR_APP_LOGIN &&
    pr?.user?.type === "Bot" &&
    pr.user.login === settings.SPONSOR_APP_LOGIN &&
    pr.base?.repo?.full_name === repo &&
    pr.base.ref === "main" &&
    pr.head?.repo?.full_name === repo &&
    pr.head.ref?.startsWith("sponsor/") &&
    validKey(pr.head.ref.slice("sponsor/".length)),
  )
}

export function allowedMaintainer(login, settings) {
  return Boolean(
    login &&
    settings.SPONSOR_MAINTAINERS?.split(",").some(
      (name) => name.trim().toLowerCase() === login.toLowerCase(),
    ),
  )
}

export function canEdit(pr, settings) {
  return allowedMaintainer(pr?.user?.login, settings) || matchesReview(pr, settings)
}

if (process.env.SPONSOR_GUARD === "true") {
  const { pull_request } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
  if (!canEdit(pull_request, process.env)) {
    console.error(
      "Only the sponsorship app and designated maintainers can change data/sponsors.json.",
    )
    process.exitCode = 1
  }
}
