import { resolveNs, resolve4, resolve6, resolveMx } from "node:dns/promises"
import { parseArgs } from "node:util"
import project from "../src/lib/project.json" with { type: "json" }

const { values } = parseArgs({
  options: {
    "dns-only": { type: "boolean" },
    mail: { type: "boolean" },
    indexed: { type: "boolean" },
  },
})
const { site: origin, repository } = project
const domain = new URL(origin).hostname
if (values["dns-only"] && values.indexed) throw new Error("Indexing checks require HTTPS")
async function check(name, run) {
  try {
    const value = await run()
    console.log("PASS", name, value || "")
  } catch (error) {
    console.error("BLOCKED", name, error.message)
    process.exitCode = 1
  }
}
async function get(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    redirect: "manual",
    headers: { "user-agent": "FreeAPIList launch checks" },
  })
  if (!res.ok) throw new Error("HTTP " + res.status)
  return res
}
await check("Domain status", async () => {
  // .dev registry endpoint listed by IANA.
  const detail = await (await get("https://pubapi.registry.google/rdap/domain/" + domain)).json()
  if (detail.ldhName?.toLowerCase() !== domain)
    throw new Error("Unexpected domain in RDAP response")
  const hold = detail.status.filter((s) => /hold|inactive|redemption|pending delete/i.test(s))
  if (hold.length) throw new Error(hold.join(", "))
  return domain
})
await check("Cloudflare nameservers", async () => {
  const ns = await resolveNs(domain)
  if (!ns.length || !ns.every((x) => x.endsWith(".ns.cloudflare.com")))
    throw new Error("Check delegation")
  return ns.join(", ")
})
await check("Public DNS", async () => {
  const answers = await Promise.allSettled([resolve4(domain), resolve6(domain)])
  if (!answers.some((a) => a.status === "fulfilled" && a.value.length))
    throw new Error("No address record")
})
if (values.mail) {
  await check("Inbound mail DNS", async () => {
    const mx = await resolveMx(domain)
    if (!mx.some((r) => r.exchange && r.exchange !== ".")) throw new Error("No mail exchanger")
    return "MX records present. Forwarding needs a separate delivery test."
  })
}

if (!values["dns-only"]) {
  for (const path of ["/", "/api/open-meteo/", "/category/weather/", "/saved/", "/compare/"]) {
    await check("HTTPS " + path, async () => {
      const html = await (await get(origin + path)).text()
      if (
        !html.includes('rel="canonical" href="' + origin + path + '"') ||
        !html.includes("FreeAPIList")
      )
        throw new Error("Incorrect site or canonical URL")
      const personal = ["/saved/", "/compare/"].includes(path)
      const robots = values.indexed && !personal ? "index,follow" : "noindex,follow"
      if (!html.includes('name="robots" content="' + robots + '"'))
        throw new Error("Expected " + robots)
      return robots
    })
  }
  await check("HTTPS sitemap", async () => {
    const xml = await (await get(origin + "/sitemap.xml")).text()
    if (!xml.includes("<loc>" + origin + "/api/open-meteo/</loc>"))
      throw new Error("Sitemap is missing API URLs")
  })
  await check("Missing pages return HTTP 404", async () => {
    const res = await fetch(origin + "/_freeapilist_missing_page_/", {
      signal: AbortSignal.timeout(12000),
      redirect: "manual",
    })
    if (res.status !== 404) throw new Error("Unexpected HTTP " + res.status)
  })
  await check("Public GitHub repository and issue templates", async () => {
    const repo = await (await get("https://api.github.com/repos/" + repository)).json()
    if (repo.private || repo.archived || repo.default_branch !== "main" || !repo.has_issues)
      throw new Error("Check repository publishing settings")
    for (const template of ["new-api.yml", "correction.yml"])
      await get(
        "https://raw.githubusercontent.com/" +
          repository +
          "/main/.github/ISSUE_TEMPLATE/" +
          template,
      )
    return repository
  })
}
