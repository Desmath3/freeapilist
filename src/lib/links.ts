const siteOrigin = new URL(import.meta.env.SITE).origin
const hint = "new-tab-hint"

export function externalLinkAttributes(
  url: Pick<URL, "protocol" | "origin">,
  currentOrigin: string,
  rel?: string | null,
  describedBy?: string | null,
) {
  if (url.protocol !== "https:" && url.protocol !== "http:") return
  if (url.origin === currentOrigin || url.origin === siteOrigin) return

  const tokens = (rel || "").split(/\s+/).filter((token) => token && !/^(no)?opener$/i.test(token))
  const descriptions = new Set(describedBy?.match(/\S+/g))
  descriptions.add(hint)
  return {
    target: "_blank",
    rel: [...tokens, "noopener"].join(" "),
    "aria-describedby": [...descriptions].join(" "),
  }
}

// Plain anchors can also appear in contributed content after the page has rendered.
export function initExternalLinks() {
  const template = document.querySelector<HTMLTemplateElement>("#external-arrow")!
  const arrow = template.content.firstElementChild!

  function update(link: HTMLAnchorElement) {
    const describedBy = link.getAttribute("aria-describedby")
    const attributes = externalLinkAttributes(link, location.origin, link.rel, describedBy)
    if (attributes) {
      for (const [name, value] of Object.entries(attributes)) {
        if (link.getAttribute(name) !== value) link.setAttribute(name, value)
      }
      if (!link.querySelector(".lucide-arrow-up-right")) link.append(arrow.cloneNode(true))
    } else if (describedBy?.split(/\s+/).includes(hint)) {
      link.querySelector(".external-arrow")?.remove()
      link.removeAttribute("target")
      link.relList.remove("noopener")
      const remaining = describedBy.split(/\s+/).filter((id) => id !== hint)
      if (remaining.length) link.setAttribute("aria-describedby", remaining.join(" "))
      else link.removeAttribute("aria-describedby")
    }
  }

  function scan(root: Element) {
    if (root instanceof HTMLAnchorElement) update(root)
    else root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(update)
  }
  scan(document.body)
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof HTMLAnchorElement) update(record.target)
      for (const node of record.addedNodes) if (node instanceof HTMLElement) scan(node)
    }
  }).observe(document.body, { subtree: true, childList: true, attributeFilter: ["href"] })

  // A script can insert and activate a link before the observer runs.
  document.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element && event.target.closest("a[href]")
      if (link instanceof HTMLAnchorElement) update(link)
    },
    true,
  )
}
