// The public site and the payment Worker must use the same prices and capacity limits.
// Category capacity applies independently to every populated category.
export const tiers = {
  category: { name: "Category exclusive", priceCents: 100, capacity: 1 },
  featured: { name: "Homepage featured", priceCents: 500, capacity: 3 },
  sidebar: { name: "Sidebar partner", priceCents: 1000, capacity: 1 },
} as const
export type Tier = keyof typeof tiers
export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && Object.hasOwn(tiers, value)
}
export const tierIds = Object.keys(tiers) as Tier[]
export const price = (id: Tier) =>
  "$" + (tiers[id].priceCents / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })
