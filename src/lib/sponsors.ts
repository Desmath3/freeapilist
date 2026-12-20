import approvals from "../../data/sponsors.json"
import { apis } from "./catalog"
import { offline, readSnapshot, resolveSponsors, workerOrigin } from "./sponsor-inventory"

const endpoint = import.meta.env.SPONSOR_WORKER_URL || process.env.SPONSOR_WORKER_URL
const token = import.meta.env.SNAPSHOT_TOKEN || process.env.SNAPSHOT_TOKEN
const site = import.meta.env.SITE_ORIGIN || process.env.SITE_ORIGIN || undefined

// Validate repository data unconditionally. Payment outages must never take the directory offline.
const fallback = resolveSponsors(apis, approvals, offline)
async function load() {
  if (!endpoint && !token) return { ...fallback, inventoryKnown: true, workerURL: "" }
  let workerURL = ""
  try {
    if (!endpoint || !token) throw Error("Incomplete billing configuration")
    workerURL = workerOrigin(endpoint)
    const snapshot = await readSnapshot(workerURL, token, fetch, site)
    return { ...resolveSponsors(apis, approvals, snapshot), inventoryKnown: true, workerURL }
  } catch {
    console.error(
      "Sponsorship snapshot unavailable. Paid placements and checkout are disabled for this build.",
    )
    return { ...fallback, inventoryKnown: false, workerURL }
  }
}
export const sponsors = await load()
export const workerURL = sponsors.workerURL
