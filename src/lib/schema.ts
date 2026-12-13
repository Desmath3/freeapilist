import { z } from "zod"
import { isEndpoint, isEvidenceUrl, isPublicText } from "../../scripts/review-policy.mjs"
export const topics = [
  "Software",
  "Earth & places",
  "Business",
  "Data & AI",
  "Media",
  "Travel",
] as const
export const categories = [
  {
    slug: "weather",
    name: "Weather",
    searchTitle: "Weather APIs for Forecasts & Alerts",
    topic: topics[1],
    keywords: "forecast climate temperature rain",
    color: "#c37a00",
    summary: "Forecasts, historical observations, weather alerts and climate data.",
  },
  {
    slug: "development",
    name: "Development",
    searchTitle: "Developer APIs for Code & Testing",
    topic: topics[0],
    keywords: "developer tools code software testing authentication",
    color: "#4731ec",
    summary: "Build tools for source code, packages, app testing and automation.",
  },
  {
    slug: "finance",
    name: "Finance",
    searchTitle: "Finance APIs for Stocks & Exchange Rates",
    topic: topics[2],
    keywords: "exchange rates currency trading crypto money payments",
    color: "#00994f",
    summary: "Compare exchange rates, market data and financial indicators.",
  },
  {
    slug: "geolocation",
    name: "Geolocation",
    searchTitle: "Geolocation APIs for IP & Address Lookup",
    topic: topics[1],
    keywords: "location maps ip geocoding places",
    color: "#e74750",
    summary: "Look up addresses, coordinates, places and network locations.",
  },
  {
    slug: "open-data",
    name: "Open data",
    searchTitle: "Open Data APIs for Public Records",
    topic: topics[3],
    keywords: "government public countries statistics",
    color: "#097bef",
    summary: "Explore public records and statistics from open data providers.",
  },
  {
    slug: "ai",
    name: "AI",
    searchTitle: "AI APIs for Text & Images",
    topic: topics[3],
    keywords: "artificial intelligence language models machine learning",
    color: "#6936ed",
    summary: "Find free access to language, image and machine learning services.",
  },
  {
    slug: "entertainment",
    name: "Entertainment",
    searchTitle: "Entertainment APIs for Movies & TV",
    topic: topics[4],
    keywords: "music games news movies tv",
    color: "#d06223",
    summary: "Discover stories, games, media and community content.",
  },
  {
    slug: "science",
    name: "Science",
    searchTitle: "Science APIs for Research & Space Data",
    topic: topics[3],
    keywords: "biology research space astronomy",
    color: "#0a836f",
    summary: "Use scientific datasets, research tools and observations in your project.",
  },
  {
    slug: "books",
    name: "Books",
    searchTitle: "Book APIs for ISBNs, Authors & Editions",
    topic: topics[4],
    keywords: "education reads publishing library literature",
    color: "#9e4692",
    summary: "Search for titles, authors, editions and library metadata.",
  },
  {
    slug: "transport",
    name: "Transport",
    searchTitle: "Transport APIs for Routes & Schedules",
    topic: topics[5],
    keywords: "transit trips travel trains flights traffic",
    color: "#00879e",
    summary: "Plan journeys with route information, departures and transport data.",
  },
  {
    slug: "animals",
    name: "Animals",
    searchTitle: "Animal APIs for Pets & Wildlife",
    topic: topics[1],
    keywords: "pets cats dogs birds wildlife breeds biodiversity animal images",
    color: "#198256",
    summary: "Explore wildlife observations, breed data, animal pictures and facts.",
  },
  {
    slug: "anime",
    name: "Anime",
    searchTitle: "Anime APIs for Shows & Manga",
    topic: topics[4],
    keywords: "manga animation series characters episodes japanese comics",
    color: "#bb4285",
    summary: "Find anime and manga titles, characters, episodes and release information.",
  },
  {
    slug: "security",
    name: "Security",
    searchTitle: "Security APIs for URLs & Threat Data",
    topic: topics[0],
    keywords: "anti-malware safety phishing abuse reputation protection",
    color: "#156992",
    summary:
      "Check links and file reputations, review abuse reports and follow security advisories.",
  },
  {
    slug: "art-design",
    name: "Art & Design",
    searchTitle: "Art & Design APIs for Images & Fonts",
    topic: topics[4],
    keywords: "art museums design icons images colors palettes fonts logos",
    color: "#b24960",
    summary:
      "Explore museum collections, match colors and find icons, fonts and other design assets.",
  },
  {
    slug: "authentication",
    name: "Authentication",
    searchTitle: "Authentication APIs for App Login",
    topic: topics[0],
    keywords: "identity sign-in login passwordless oidc oauth",
    color: "#6056b2",
    summary: "Compare hosted sign-in services, passwordless login options and free user limits.",
  },
  {
    slug: "blockchain",
    name: "Blockchain",
    searchTitle: "Blockchain APIs for Network Data",
    topic: topics[2],
    keywords: "crypto ethereum networks chains web3 blocks",
    color: "#86651a",
    summary: "Read network data, compare public gateways and explore blockchain projects.",
  },
  {
    slug: "business",
    name: "Business",
    searchTitle: "Business APIs for Company Data",
    topic: topics[2],
    keywords: "companies corporate registry tenders invoicing marketing productivity",
    color: "#13716e",
    summary: "Look up companies and suppliers, process invoices and connect business tools.",
  },
  {
    slug: "calendar",
    name: "Calendar",
    searchTitle: "Calendar APIs for Holidays & Workdays",
    topic: topics[0],
    keywords: "dates calendar holidays working days observances scheduling events",
    color: "#b54252",
    summary: "Check public holidays, working days, observances and local calendars.",
  },
  {
    slug: "cloud-storage",
    name: "Cloud Storage",
    searchTitle: "Cloud Storage APIs for Files & Images",
    topic: topics[0],
    keywords: "file sharing cloud storage documents uploads drive hosting images",
    color: "#1867a9",
    summary: "Browse cloud files, store uploads and manage hosted documents and images.",
  },
  {
    slug: "continuous-integration",
    name: "Continuous Integration",
    searchTitle: "Continuous Integration APIs for Builds",
    topic: topics[0],
    keywords: "ci cd continuous integration devops pipelines builds testing status",
    color: "#49771d",
    summary: "Check build results, follow deployment pipelines and monitor service health.",
  },
  {
    slug: "cryptocurrency",
    name: "Cryptocurrency",
    searchTitle: "Cryptocurrency APIs for Prices & Markets",
    topic: topics[2],
    keywords: "crypto bitcoin ethereum tokens exchanges price market data",
    color: "#a46916",
    summary: "Look up digital asset prices, historical market data and network statistics.",
  },
  {
    slug: "data-validation",
    name: "Data Validation",
    searchTitle: "Data Validation APIs for Forms & IDs",
    topic: topics[0],
    keywords: "validation normalize format address vat registration identifiers",
    color: "#0a7786",
    summary: "Check field formats, standardize input and validate business identifiers.",
  },
  {
    slug: "dictionaries",
    name: "Dictionaries",
    searchTitle: "Dictionary APIs for Words & Synonyms",
    topic: topics[4],
    keywords: "words spelling definitions vocabulary thesaurus pronunciation synonyms language",
    color: "#7353ab",
    summary:
      "Look up words, hear pronunciations and find definitions, synonyms and word game data.",
  },
  {
    slug: "productivity",
    name: "Documents & Productivity",
    searchTitle: "Productivity APIs for Documents & Tasks",
    topic: topics[2],
    keywords: "documents office collaboration notes pdf spreadsheets tasks productivity",
    color: "#2562a2",
    summary: "Create documents, transform files and work with notes, tasks and team workspaces.",
  },
  {
    slug: "email",
    name: "Email",
    searchTitle: "Email APIs for Sending & Testing",
    topic: topics[0],
    keywords: "email messaging inbox newsletters transactional delivery testing templates",
    color: "#7050bd",
    summary:
      "Compare email delivery limits, test message layouts and manage inboxes and templates.",
  },
  {
    slug: "environment",
    name: "Environment",
    searchTitle: "Environment APIs for Air Quality & Energy",
    topic: topics[1],
    keywords:
      "air quality climate solar carbon emissions soil electricity sustainability energy grid",
    color: "#168351",
    summary:
      "Explore air quality, soil and emissions data alongside solar forecasts and electricity prices.",
  },
  {
    slug: "events",
    name: "Events",
    searchTitle: "Event APIs for Venues & Tickets",
    topic: topics[4],
    keywords: "tickets concerts conferences festivals venues live shows listings events",
    color: "#cb3952",
    summary:
      "Find local events, browse venues and look up festival schedules and ticket information.",
  },
  {
    slug: "food",
    name: "Food & Drink",
    searchTitle: "Food APIs for Recipes & Nutrition",
    topic: topics[3],
    keywords: "food drinks recipes ingredients nutrition groceries meals beverages",
    color: "#b55121",
    summary: "Look up ingredients, compare nutrition labels and find recipes for meals and drinks.",
  },
  {
    slug: "games",
    name: "Games & Comics",
    searchTitle: "Games & Comics APIs for Characters & Cards",
    topic: topics[4],
    keywords: "gaming video games comics tabletop board games trading cards game data collectibles",
    color: "#614ac1",
    summary:
      "Explore game worlds, track collectibles and look up characters, cards and tabletop rules.",
  },
  {
    slug: "government",
    name: "Government",
    searchTitle: "Government APIs for Laws & Statistics",
    topic: topics[3],
    keywords:
      "government civic public sector administration legislation official statistics open data",
    color: "#315a9e",
    summary:
      "Search government data catalogs, legislation, public spending and official statistics.",
  },
  {
    slug: "health",
    name: "Health",
    searchTitle: "Health APIs for Medical Data & Statistics",
    topic: topics[3],
    keywords: "health care public health statistics hospitals healthcare resources wellbeing",
    color: "#b54569",
    summary:
      "Find public health statistics, healthcare directories and patient information resources.",
  },
  {
    slug: "jobs",
    name: "Jobs",
    searchTitle: "Job APIs for Openings & Remote Work",
    topic: topics[2],
    keywords: "careers employment jobs hiring vacancies remote roles listings job boards",
    color: "#167b67",
    summary: "Search job openings by location, occupation and remote work options.",
  },
  {
    slug: "music",
    name: "Music",
    searchTitle: "Music APIs for Artists, Albums & Songs",
    topic: topics[4],
    keywords: "music audio musicians artists albums radio streaming tracks songs",
    color: "#7746cf",
    summary: "Look up artists, albums, recordings, radio stations and performance dates.",
  },
  {
    slug: "news",
    name: "News",
    searchTitle: "News APIs for Headlines & Articles",
    topic: topics[4],
    keywords: "news journalism articles newspapers headlines feeds archives press",
    color: "#395cb4",
    summary: "Search headlines, track reporting by topic and discover newspaper archives.",
  },
  {
    slug: "shopping",
    name: "Shopping",
    searchTitle: "Shopping APIs for Products & Prices",
    topic: topics[2],
    keywords: "shopping retail products prices stores ecommerce coupons",
    color: "#aa4b16",
    summary: "Find product catalogs, compare prices and look up retail offers.",
  },
  {
    slug: "social",
    name: "Social",
    searchTitle: "Social Media APIs for Posts & Feeds",
    topic: topics[4],
    keywords: "social networks communities posts forums discussions",
    color: "#12736f",
    summary: "Explore public discussions and build integrations for online communities.",
  },
  {
    slug: "sports",
    name: "Sports",
    searchTitle: "Sports APIs for Scores & Schedules",
    topic: topics[4],
    keywords: "sports fixtures teams tournaments scores leagues rankings",
    color: "#236d48",
    summary: "Follow teams, check match schedules and compare historical results.",
  },
]
export const periods = [
  "second",
  "3 seconds",
  "5 seconds",
  "10 seconds",
  "minute",
  "5 minutes",
  "hour",
  "day",
  "week",
  "month",
  "year",
] as const
export const authLabels = {
  none: "No key",
  key: "API key",
  oauth: "OAuth",
  header: "Header",
  account: "Account",
}
export const useLabels = { allowed: "Allowed", restricted: "Restricted", unknown: "Check terms" }
const plain = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .refine(isPublicText, "Remove credentials and referral codes")
const link = z
  .string()
  .refine(isEvidenceUrl, "Use a public HTTPS URL without credentials or referral codes")
export const product = z.strictObject({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine(isPublicText),
  name: plain,
  provider: plain,
  category: z.enum(categories.map((c) => c.slug)),
  description: plain,
  summary: plain.max(52).optional(),
  auth: z.enum(["none", "key", "oauth", "header", "account"]),
  commercial: z.enum(["allowed", "restricted", "unknown"]),
  quota: z.strictObject({ limit: z.number().int().positive(), period: z.enum(periods) }).nullable(),
  allowance: plain.max(46).optional(),
  terms: plain,
  docs: link,
  source: link,
  reviewed: z.iso.date().refine((d) => d <= new Date().toISOString().slice(0, 10)),
  endpoints: z.array(plain.refine(isEndpoint, "Use an HTTP method and path only")).min(1),
  tags: z.array(plain).min(2),
})
export type API = z.infer<typeof product>
export function quotaText(api: API) {
  return api.quota
    ? api.quota.limit.toLocaleString("en-US") + " / " + api.quota.period
    : api.allowance || "Free access"
}
export function reviewDate(date: string) {
  return new Date(date + "T00:00:00Z").toLocaleDateString("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  })
}
