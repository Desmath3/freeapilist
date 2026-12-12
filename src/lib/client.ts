import { categoryResults, selection, toggle } from "./directory"
import { initExternalLinks } from "./links"
import { initDirectory } from "./results"

initExternalLinks()

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const all = <T extends HTMLElement = HTMLElement>(selector: string) => [
  ...document.querySelectorAll<T>(selector),
]
let timer: number
function notify(message: string, compare = false) {
  const toast = $("#toast")
  clearTimeout(timer)
  toast.hidden = false
  toast.textContent = message
  if (compare) {
    const a = document.createElement("a")
    a.href = "/compare/"
    a.textContent = "View comparison →"
    toast.append(a)
  }
  timer = window.setTimeout(() => (toast.hidden = true), 4500)
}
const prefix = "freeapilist."
function read(key: string) {
  try {
    return localStorage.getItem(prefix + key)
  } catch {
    return null
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(prefix + key, value)
  } catch {
    notify("Browser storage is unavailable. Changes last until you leave this page.")
  }
}
const products: string[] = JSON.parse(document.body.dataset.products!)
const links = all("[data-pin-link]")
const categories = links.map((el) => el.dataset.pinLink!)
let saved = selection(read("saved"), products, [], products.length)
let compare = selection(read("compare"), products, [], 4)
let pins = selection(read("pins"), categories, categories.slice(0, 6), 6)
const results = initDirectory(() => saved, read, write)
let updateCategories = () => {}
function refresh() {
  for (const btn of all("[data-save]")) {
    const active = saved.includes(btn.dataset.save!)
    btn.setAttribute("aria-pressed", String(active))
    btn.title = active ? "Remove bookmark" : "Save API"
  }
  for (const box of all<HTMLInputElement>("[data-compare]"))
    box.checked = compare.includes(box.dataset.compare!)
  for (const col of all("[data-column]")) {
    col.hidden = !compare.includes(col.dataset.column!)
    col.style.order = String(compare.indexOf(col.dataset.column!))
  }
  if ($("#comparisons")) {
    $("#compare-empty").hidden = !!compare.length
    $("#compare-text").textContent =
      compare.length === 1
        ? "Add another API to compare its free plan."
        : "Compare up to four free plans side by side."
    $("#comparisons").style.setProperty("--total", String(Math.max(1, compare.length)))
  }
  $('[data-count="saved"]').textContent = saved.length ? String(saved.length) : ""
  $('[data-count="compare"]').textContent = compare.length ? String(compare.length) : ""
  for (const link of links) link.hidden = !pins.includes(link.dataset.pinLink!)
  for (const slug of pins) $("#shortcuts").append(links.find((a) => a.dataset.pinLink === slug)!)
  updateCategories()
  if ($("#directory")?.dataset.mode === "saved") results?.()
}
function updateCompare(slug: string) {
  const next = toggle(compare, slug, 4)
  if (compare === next) notify("Choose up to four APIs. Remove one to add another.", true)
  else {
    compare = next
    if (compare.includes(slug)) notify(compare.length + " of 4 selected", true)
    else $("#toast").hidden = true
    write("compare", JSON.stringify(compare))
  }
  refresh()
}
for (const el of all("[data-save]"))
  el.onclick = () => {
    const slug = el.dataset.save!
    saved = toggle(saved, slug, products.length)
    notify(saved.includes(slug) ? "Added to Saved APIs" : "Bookmark removed")
    write("saved", JSON.stringify(saved))
    refresh()
  }
for (const box of all("[data-compare]")) box.onchange = () => updateCompare(box.dataset.compare!)
for (const el of all("[data-remove]")) el.onclick = () => updateCompare(el.dataset.remove!)
if ($("#categories")) {
  let mode = "0"
  const search = $<HTMLInputElement>("#search")
  const rows = all("[data-category]").map((el) => ({
    el,
    group: el.parentElement!,
    name: el.querySelector("a")!.textContent!,
    topic: el.dataset.topic!,
    keywords: el.dataset.keywords!,
    slug: el.dataset.category!,
  }))
  const flat = $("#flat")
  const dialog = $<HTMLDialogElement>("#replace")
  function changePins(next: string[]) {
    pins = next
    write("pins", JSON.stringify(next))
    refresh()
  }
  updateCategories = () => {
    const visible = categoryResults(rows, search.value, mode === "2" ? pins : null)
    const matches = new Set(visible)
    for (const row of rows) {
      const btn = row.el.querySelector("button")!
      btn.setAttribute("aria-pressed", String(pins.includes(row.slug)))
      btn.title = (pins.includes(row.slug) ? "Unpin " : "Pin ") + row.name
      btn.setAttribute("aria-label", btn.title)
      row.el.hidden = !matches.has(row)
      if (mode === "0" && row.el.parentElement !== row.group) row.group.append(row.el)
    }
    $(".groups").hidden = mode !== "0"
    flat.hidden = mode === "0"
    if (mode !== "0") {
      visible.sort((a, b) =>
        mode === "1"
          ? a.name.localeCompare(b.name, "en")
          : pins.indexOf(a.slug) - pins.indexOf(b.slug),
      )
      for (const row of visible) flat.append(row.el)
    }
    for (const group of all(".topic"))
      group.hidden = !group.querySelector(".category-row:not([hidden])")
    $("#no-categories").hidden = !!visible.length
    $("#no-categories").textContent =
      mode === "2" && !pins.length
        ? "No pins yet. Choose a category in By topic or A–Z."
        : "No matching categories."
    for (const btn of all("[data-sort]"))
      btn.setAttribute("aria-pressed", String(btn.dataset.sort === mode))
  }
  for (const row of rows)
    row.el.querySelector("button")!.onclick = () => {
      if (pins.includes(row.slug) || pins.length < 6) return changePins(toggle(pins, row.slug, 6))
      $("#new-category").textContent = row.name
      $("#choices").replaceChildren(
        ...pins.map((slug) => {
          const button = document.createElement("button")
          button.textContent = rows.find((r) => r.slug === slug)!.name
          button.onclick = () => {
            dialog.close()
            changePins(pins.map((s) => (s === slug ? row.slug : s)))
          }
          return button
        }),
      )
      dialog.showModal()
    }
  $("#cancel-pin").onclick = () => dialog.close()
  search.oninput = updateCategories
  for (const btn of all("[data-sort]"))
    btn.onclick = () => {
      mode = btn.dataset.sort!
      updateCategories()
    }
}
refresh()
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    if (document.body.classList.contains("open")) drawer(false)
    sync()
  }
})
window.addEventListener("storage", sync)
function sync() {
  saved = selection(read("saved"), products, [], products.length)
  compare = selection(read("compare"), products, [], 4)
  pins = selection(read("pins"), categories, categories.slice(0, 6), 6)
  refresh()
}
let scrollBeforeMenu = 0
function drawer(open: boolean) {
  if (open) scrollBeforeMenu = window.scrollY
  document.body.classList.toggle("open", open)
  $("#menu").setAttribute("aria-expanded", String(open))
  $("#main").inert = open
  $(".topbar").inert = open
  $(".skip").inert = open
  $("#toast").inert = open
  $("#scrim").hidden = !open
  if (open) {
    $("#sidebar").scrollTop = 0
    $("#close").focus({ preventScroll: true })
  } else {
    $("#menu").focus({ preventScroll: true })
    window.scrollTo(0, scrollBeforeMenu)
  }
}
$("#menu").onclick = () => drawer(true)
$("#close").onclick = $(".scrim").onclick = () => drawer(false)
matchMedia("(min-width: 901px)").onchange = (e) => {
  if (e.matches && document.body.classList.contains("open")) drawer(false)
}
document.addEventListener("keydown", (e) => {
  if (document.body.classList.contains("open")) {
    if (e.key === "Escape") drawer(false)
    if (e.key === "Tab") {
      const links = all("#sidebar a, #sidebar button").filter((el) => el.getClientRects().length)
      const first = links[0],
        last = links[links.length - 1]
      if (document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault()
        const next = e.shiftKey ? last : first
        next.focus()
      }
    }
    return
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && $("#search")) {
    e.preventDefault()
    $<HTMLInputElement>("#search").select()
  }
})
const key = import.meta.env.PUBLIC_POSTHOG_KEY
if (
  key &&
  !location.pathname.startsWith("/sponsor/return/") &&
  import.meta.env.PUBLIC_LAUNCH === "true" &&
  location.origin === new URL(import.meta.env.SITE).origin &&
  navigator.doNotTrack !== "1" &&
  !("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)
) {
  const host = import.meta.env.PUBLIC_POSTHOG_REGION === "eu" ? "eu" : "us"
  const distinct_id = crypto.randomUUID()
  const track = (event: string, properties: object = {}) =>
    fetch("https://" + host + ".i.posthog.com/i/v0/e/", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      referrerPolicy: "no-referrer",
      credentials: "omit",
      keepalive: true,
      body: JSON.stringify({
        api_key: key,
        event,
        distinct_id,
        properties: {
          ...properties,
          path: location.pathname,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      }),
    }).catch(() => {})
  track("directory_view")
  document.addEventListener("change", (e) => {
    if ((e.target as HTMLElement).closest(".filters,#search")) track("directory_filter")
  })
}
