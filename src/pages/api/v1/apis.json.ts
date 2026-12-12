import type { APIRoute } from "astro"
import { apis } from "../../../lib/catalog"
export const GET: APIRoute = () => Response.json(apis)
