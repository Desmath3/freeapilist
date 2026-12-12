import { matches, type SearchRow } from "./directory"
export function initDirectory(
  saved: () => string[],
  read: (key: string) => string | null,
  write: (key: string, value: string) => void,
) {
  const root = document.querySelector<HTMLElement>("#directory")
  if (!root) return
  const $ = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    document.getElementById(id) as T
  const list = $("results")
  const rows = [...list.querySelectorAll<HTMLElement>("article")].map((el) => {
    const d = el.dataset
    const row: SearchRow = {
      text: d.search!,
      auth: d.auth!,
      commercial: d.use!,
      quota: d.limit ? { limit: Number(d.limit), period: d.period! } : null,
    }
    return { el, row, slug: d.api!, name: el.querySelector("h3")!.textContent! }
  })
  const search = $("search"),
    noKey = $("no-key"),
    commercial = $("commercial"),
    known = $("known"),
    auth = $<HTMLSelectElement>("authentication"),
    sort = $<HTMLSelectElement>("sort")
  const minimum = $("minimum"),
    period = $<HTMLSelectElement>("period")
  const menus = [...root.querySelectorAll("details")]
  const promotions = root.querySelectorAll<HTMLElement>("#featured, #category-promo")
  let size = 12,
    min = 0,
    unit = "month"
  function close() {
    for (const menu of menus) menu.open = false
  }
  function render() {
    const bookmarks = saved()
    const mode = root!.dataset.mode
    const selected = mode === "saved" ? rows.filter((r) => bookmarks.includes(r.slug)) : rows
    const filter = {
      q: search.value,
      auth: auth.value,
      commercial: commercial.checked,
      min,
      period: unit,
    }
    const active = !!(filter.q || filter.auth || filter.commercial || min || known.checked)
    for (const promotion of promotions) promotion.hidden = active
    const visible = selected.filter(
      (r) => (!known.checked || r.row.quota) && matches(r.row, filter),
    )
    if (sort.value !== "reviewed")
      visible.sort((a, b) => (sort.value === "az" ? 1 : -1) * a.name.localeCompare(b.name, "en"))
    const batch = visible.slice(0, size)
    for (const { el } of rows) el.hidden = true
    for (const { el } of batch) el.hidden = false
    list.prepend(...batch.map(({ el }) => el))
    list.hidden = false
    const count = visible.length
    $("result-title").textContent =
      !active && mode === "home" ? "Explore APIs" : count + (count === 1 ? " API" : " APIs")
    $("empty").hidden = !!count
    if (mode === "saved") {
      const start = !bookmarks.length
      $("empty").querySelector("h2")!.textContent = start ? "No bookmarks yet" : "No matches"
      $("empty").querySelector("p")!.textContent = start
        ? "Select the bookmark on an API to save it here."
        : "Try another search or adjust the filters."
    }
    $("more").hidden = count <= size
    $("progress").textContent = count > size ? "Showing " + size + " of " + count : ""
    $("reset").hidden = !active
    $("limit-label").textContent = min ? min.toLocaleString("en-US") + " / " + unit : "Min. calls"
    menus[0].classList.toggle("selected", !!min)
    menus[1].classList.toggle(
      "selected",
      !!(known.checked || (auth.value && auth.value !== "none")),
    )
  }
  function resetPage() {
    size = 12
    const url = new URL(location.href)
    if (
      url.searchParams.has("q") &&
      root!.dataset.mode === "home" &&
      url.searchParams.get("q") !== search.value
    ) {
      url.searchParams.delete("q")
      history.replaceState(history.state, "", url)
    }
    render()
  }
  function setView(v: string) {
    list.classList.toggle("list-view", v === "list")
    for (const button of root!.querySelectorAll<HTMLElement>("[data-view]"))
      button.setAttribute("aria-pressed", String(button.dataset.view === v))
  }
  for (const button of root.querySelectorAll<HTMLElement>("[data-view]"))
    button.onclick = () => {
      const v = button.dataset.view!
      setView(v)
      write("view", v)
    }
  setView(read("view") || "grid")
  search.oninput = resetPage
  noKey.onchange = () => {
    auth.value = noKey.checked ? "none" : ""
    resetPage()
  }
  auth.onchange = () => {
    noKey.checked = auth.value === "none"
    resetPage()
  }
  commercial.onchange = known.onchange = sort.onchange = resetPage
  $("min-form").onsubmit = (e) => {
    e.preventDefault()
    min = Number(minimum.value)
    unit = period.value
    close()
    resetPage()
  }
  $("remove-limit").onclick = () => {
    min = 0
    minimum.value = ""
    close()
    resetPage()
  }
  $("done-filters").onclick = close
  $("more").onclick = () => {
    size += 12
    render()
  }
  $("reset").onclick = () => {
    min = 0
    minimum.value = auth.value = search.value = ""
    noKey.checked = commercial.checked = known.checked = false
    close()
    resetPage()
    search.focus()
  }
  for (const menu of menus)
    menu.querySelector("summary")!.onclick = () => {
      if (!menu.open) {
        for (const other of menus) if (other !== menu) other.open = false
        if (menu === menus[0]) {
          minimum.value = min ? String(min) : ""
          period.value = unit
        }
      }
    }
  document.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest("details")) close()
  })
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const open = menus.find((menu) => menu.open)
      close()
      open?.querySelector("summary")?.focus()
    }
  })
  if (location.pathname === "/")
    search.value = (new URLSearchParams(location.search).get("q") || "").slice(0, 160)
  // Store each visit separately so going Back restores even a non-cached static page.
  window.addEventListener("pagehide", () => {
    const directory = {
      q: search.value,
      auth: auth.value,
      commercial: commercial.checked,
      known: known.checked,
      sort: sort.value,
      min,
      unit,
      size,
      y: window.scrollY,
    }
    history.replaceState({ ...history.state, directory }, "")
  })
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming
  const visit = navigation?.type === "back_forward" && history.state?.directory
  if (visit) {
    search.value = visit.q
    auth.value = visit.auth
    noKey.checked = auth.value === "none"
    commercial.checked = visit.commercial
    known.checked = visit.known
    sort.value = visit.sort
    min = visit.min
    unit = visit.unit
    size = visit.size
    window.addEventListener(
      "pageshow",
      () => {
        requestAnimationFrame(() => window.scrollTo(0, visit.y))
      },
      { once: true },
    )
  }
  render()
  return render
}
