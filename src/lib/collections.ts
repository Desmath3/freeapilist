export const collections = [
  {
    slug: "bike-commute",
    name: "Bike commute planner",
    description: "Show nearby rental bikes and the chance of rain during a ride.",
    steps: [
      {
        slug: "citybikes",
        label: "Locate a station",
        text: "Use the network list to choose a city, then fetch its stations. Keep the station coordinates and show when the number of available bikes was updated.",
      },
      {
        slug: "open-meteo",
        label: "Check the next hour",
        text: "Use the selected station’s latitude and longitude to request hourly rain and wind forecasts. Cache by area so nearby stations share a forecast. This combination suits noncommercial projects.",
      },
    ],
  },
  {
    slug: "developer-digest",
    name: "Developer news digest",
    description:
      "Connect Hacker News discussions with the repositories and Python packages behind them.",
    steps: [
      {
        slug: "hacker-news",
        label: "Select the stories",
        text: "Start with the top story IDs. Fetch items only for the first page of your digest and keep the story ID for the discussion link.",
      },
      {
        slug: "github-rest",
        label: "Enrich repository links",
        text: "For github.com links, extract the owner and repository name. Cache the language and star count, and limit anonymous requests to the hourly budget.",
      },
      {
        slug: "pypi",
        label: "Show package releases",
        text: "For pypi.org project links, look up the package name. Show the latest version and link back to the project for release notes.",
      },
    ],
  },
  {
    slug: "reading-list",
    name: "Personal reading list",
    description:
      "Build a bookshelf with edition details, library records and links to public domain audio.",
    steps: [
      {
        slug: "open-library",
        label: "Find an edition",
        text: "Search by title and author, then let the reader choose the right edition. Keep the ISBN alongside the work ID to avoid mixing different editions.",
      },
      {
        slug: "hathitrust",
        label: "Check access rights",
        text: "Look up the selected ISBN in HathiTrust. Show access information with the catalog link so readers can distinguish full views from limited records.",
      },
      {
        slug: "librivox",
        label: "Find audio editions",
        text: "Search the title and author for volunteer recordings. List the language and reader where available and link to the original recording.",
      },
    ],
  },
  {
    slug: "travel-budget",
    name: "Travel budget tracker",
    description: "Compare spending in two currencies and add local context for a destination.",
    steps: [
      {
        slug: "frankfurter",
        label: "Convert expenses by date",
        text: "Group receipts by date and currency pair. Fetch the corresponding reference rate once for each group and keep the effective date for weekends and holidays.",
      },
      {
        slug: "world-bank-indicators",
        label: "Add country context",
        text: "Use a country code to fetch annual inflation data. Show the year clearly and keep it separate from the currency conversion for each receipt.",
      },
    ],
  },
  {
    slug: "research-explorer",
    name: "Research explorer",
    description: "Turn a paper’s DOI into a trail of authors, references and related datasets.",
    steps: [
      {
        slug: "crossref",
        label: "Look up the original paper",
        text: "Read the title, publication date and authors by DOI. Keep the identifiers in the references when the publisher supplies them.",
      },
      {
        slug: "openalex",
        label: "Follow related work",
        text: "Search by identifier to find the matching work, then use stable author IDs to find related publications. Page through results within the free budget.",
      },
      {
        slug: "datacite",
        label: "Link the underlying data",
        text: "Look for dataset records with related identifiers that match the original DOI. Check the dataset license before offering downloads.",
      },
    ],
  },
  {
    slug: "movie-night",
    name: "Movie night picker",
    description: "Build a group watchlist with film options and a series episode guide.",
    steps: [
      {
        slug: "tmdb",
        label: "Collect movie candidates",
        text: "Search for a title and keep the year with each candidate to disambiguate remakes. Include the required TMDB credits in your noncommercial app.",
      },
      {
        slug: "tvmaze",
        label: "Add a series option",
        text: "Use separate TVmaze IDs for shows. Display the next episode’s air date when available and include a link to credit the source.",
      },
    ],
  },
]
