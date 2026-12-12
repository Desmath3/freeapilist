import type { APIRoute } from "astro"
import { publicInventory } from "../../../lib/sponsor-inventory"
import { sponsors } from "../../../lib/sponsors"

export const GET: APIRoute = () => Response.json(publicInventory(sponsors))
