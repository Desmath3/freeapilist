import { tiers, price, isTier, type Tier } from "./sponsor-config"
import project from "./project.json" with { type: "json" }

interface Product {
  slug: string
  name: string
  category: string
  summary: string
  auth: string
  quota: string
}
interface Inventory {
  enabled: boolean
  available: Record<Tier, number>
  open: string[]
  featured: string[]
}
interface Draft {
  tier: Tier
  slug: string
  category?: string
  tagline?: string
}
const draftKey = "freeapilist.booking-draft"
const referenceKey = "freeapilist.booking-reference"
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
function getDraft(): Draft | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey) || "null")
    if (value && isTier(value.tier) && typeof value.slug === "string") return value
  } catch {
    /* Browsing and previewing remain available without storage. */
  }
}
async function post(worker: string, path: string, payload: unknown) {
  return fetch(worker + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    credentials: "omit",
    signal: AbortSignal.timeout(20000),
  })
}
export function approvalTarget(value: unknown, siteOrigin: string) {
  if (typeof value !== "string") throw Error("Missing approval URL")
  const url = new URL(value)
  const expected =
    siteOrigin === project.site ? "https://www.paypal.com" : "https://www.sandbox.paypal.com"
  if (url.protocol !== "https:" || url.origin !== expected || url.username || url.password)
    throw Error("Unexpected approval URL")
  return url.href
}

export function initBooking() {
  const root = byId("booking-grid")
  const worker = root.dataset.worker
  const inventory: Inventory = JSON.parse(root.dataset.inventory!)
  const products: Product[] = JSON.parse(root.dataset.products!)
  const tier = byId<HTMLSelectElement>("booking-tier"),
    category = byId<HTMLSelectElement>("booking-category"),
    product = byId<HTMLSelectElement>("product"),
    tagline = byId<HTMLTextAreaElement>("tagline")
  const submit = byId<HTMLButtonElement>("continue")
  const status = byId("checkout-status").querySelector("span")!
  const params = new URLSearchParams(location.search)
  const requested = params.get("tier")
  const prior = getDraft()
  tier.value = isTier(requested) ? requested : prior?.tier || "featured"
  const selected = params.get("cat") || prior?.category
  if (selected && Array.from(category.options).some((c) => c.value === selected))
    category.value = selected
  else category.value = inventory.open[0] || ""
  const resume =
    prior?.tier === tier.value && (tier.value !== "category" || prior.category === category.value)
  if (resume && typeof prior.tagline === "string") tagline.value = prior.tagline.slice(0, 110)
  const basicNotice = status.textContent!
  let busy = false
  function choice(): Draft {
    return {
      tier: tier.value as Tier,
      slug: product.value,
      ...(tier.value === "category" ? { category: category.value } : {}),
      ...(tagline.value.trim() ? { tagline: tagline.value.trim() } : {}),
    }
  }
  function preview() {
    const order = choice(),
      id = order.tier
    const selected = products.find((a) => a.slug === order.slug)
    const name = byId("sample-name")
    name.hidden = !selected
    name.querySelector("strong")!.textContent = selected?.name || ""
    byId("sample-product").querySelector("p")!.textContent = selected
      ? order.tagline || selected.summary
      : "Select an API to see its free allowance and description here."
    byId("sample-facts").textContent = selected ? selected.quota + " · " + selected.auth : ""
    byId("order-info").textContent = [
      selected?.name,
      id === "category" ? category.selectedOptions[0]?.textContent : "",
    ]
      .filter(Boolean)
      .join(" · ")
    byId("remaining").textContent = tagline.value.length + " / 110"
    byId("tier-name").textContent = tiers[id].name
    byId("monthly").textContent = price(id) + "/month"
    byId("due").textContent = price(id) + " USD"
    const recurring = document.getElementById("recurring")
    if (recurring) recurring.textContent = price(id)
    const sold =
      !inventory.available[id] || (id === "category" && !inventory.open.includes(category.value))
    submit.disabled = busy || sold || !worker || !inventory.enabled || !selected
    if (!busy)
      status.textContent = sold
        ? "This placement is fully booked. Choose another placement."
        : basicNotice
  }
  function options(keep = "") {
    const isCategory = tier.value === "category"
    byId("category-label").hidden = !isCategory
    category.disabled = !isCategory
    category.required = isCategory
    const list = products.filter(
      (a) =>
        (!isCategory || a.category === category.value) &&
        (tier.value !== "featured" || !inventory.featured.includes(a.slug)),
    )
    product.replaceChildren(
      new Option("Select an API", ""),
      ...list.map((a) => new Option(a.name, a.slug)),
    )
    if (list.some((a) => a.slug === keep)) product.value = keep
    preview()
  }
  tier.onchange = category.onchange = () => options(product.value)
  product.onchange = tagline.oninput = preview
  options(resume ? prior.slug : "")
  const controls = [tier, product, category, tagline]
  function unlock() {
    busy = false
    for (const el of controls) el.disabled = false
    category.disabled = tier.value !== "category"
    submit.disabled = false
  }
  byId<HTMLFormElement>("booking").onsubmit = async (event) => {
    event.preventDefault()
    if (submit.disabled || !worker || !inventory.enabled || busy) return
    const order = choice()
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(order))
      sessionStorage.removeItem(referenceKey)
    } catch {
      status.textContent = "Allow session storage so this tab can confirm your PayPal payment."
      return
    }
    busy = true
    submit.disabled = true
    status.textContent = "Checking availability with PayPal…"
    for (const el of controls) el.disabled = true
    let redirecting = false
    try {
      const result = await post(worker, "/checkout", order)
      if (!result.ok) {
        status.textContent =
          result.status === 409
            ? "This spot is no longer available. Choose another placement."
            : result.status === 400
              ? "Check your API, category, and tagline."
              : "Checkout is unavailable. Please try again later."
        return
      }
      const { approvalUrl, reference } = await result.json()
      const target = approvalTarget(approvalUrl, location.origin)
      if (typeof reference !== "string" || !reference) throw Error("Missing checkout reference")
      sessionStorage.setItem(referenceKey, reference)
      location.assign(target)
      redirecting = true
    } catch {
      status.textContent = "Couldn’t open PayPal. Please try again."
    } finally {
      if (!redirecting) unlock()
    }
  }
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      unlock()
      preview()
    }
  })
}

// Session storage can select a tier, but only these fixed local links reach the DOM.
const resumeLinks: Record<Tier, string> = {
  category: "/sponsor/book/?tier=category",
  featured: "/sponsor/book/?tier=featured",
  sidebar: "/sponsor/book/?tier=sidebar",
}
const receipts = {
  pending: [
    "Payment received",
    "Pending review. A maintainer will check your placement before publication. Rejected placements receive a full refund.",
  ],
  active: [
    "Sponsorship approved",
    "Your placement is approved for publication. Changes appear after the directory updates.",
  ],
  refund_pending: [
    "Refund pending",
    "We couldn’t fulfill this placement. We’re confirming the refund with PayPal.",
  ],
  refunded: [
    "Payment refunded",
    "Your payment was refunded. Check your subscription status in PayPal.",
  ],
  canceled: ["Subscription canceled", "Check your PayPal account for the final payment details."],
  expired: ["Subscription expired", "The paid period has ended. You can choose a new placement."],
}
export function initReceipt() {
  const worker = byId("receipt").dataset.worker
  const result = new URLSearchParams(location.search).get("result")
  // Clear provider-supplied identifiers before offering any onward navigation.
  if (location.search) history.replaceState(null, "", location.pathname)
  const retry = byId<HTMLButtonElement>("retry")
  const show = (title: string, detail: string) => {
    byId("receipt").querySelector("h1")!.textContent = title
    byId("receipt-message").textContent = detail
  }
  if (result === "cancel") {
    show(
      "Checkout canceled",
      "You left PayPal before completing checkout. You can return to your selection.",
    )
    const draft = getDraft()
    if (draft) {
      const resume = byId<HTMLAnchorElement>("resume")
      resume.href = resumeLinks[draft.tier]
      resume.hidden = false
    }
    return
  }
  let reference: string | null = null
  try {
    reference = sessionStorage.getItem(referenceKey)
  } catch {
    /* Without a private reference no payment can be confirmed. */
  }
  const unknown = () =>
    show(
      "Payment unconfirmed",
      "Check your PayPal activity before trying again. This page could not confirm a payment.",
    )
  if (!worker || !reference) return unknown()
  let attempts = 0
  async function check() {
    retry.hidden = true
    show("Confirming payment", "Checking your current payment status with PayPal…")
    try {
      const res = await post(worker!, "/status", { reference })
      if (!res.ok) throw Error("Unavailable")
      const { status, until } = await res.json()
      if (status === "confirming" && ++attempts < 6) {
        window.setTimeout(check, 3000)
        return
      }
      if (typeof status === "string" && Object.hasOwn(receipts, status)) {
        const [heading, detail] = receipts[status as keyof typeof receipts]
        show(
          heading,
          detail +
            ((status === "active" || status === "pending") && /^\d{4}-\d{2}-\d{2}$/.test(until)
              ? " Paid through " + until + " UTC."
              : ""),
        )
        retry.hidden = status !== "refund_pending" && status !== "pending"
        sessionStorage.removeItem(draftKey)
        return
      }
    } catch {
      /* Transient failures must never look like a successful payment. */
    }
    unknown()
    retry.hidden = false
  }
  retry.onclick = () => {
    attempts = 0
    void check()
  }
  void check()
}
