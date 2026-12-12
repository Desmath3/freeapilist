# Review one API catalog at a time

Run the importer from the repository root with Python 3.9 or newer. It uses the standard library. The only built-in network source is [public-apis/public-apis](https://github.com/public-apis/public-apis). Each invocation reads one source. It never visits the providers in that source or creates public listings.

## Import the public-apis catalog

```sh
npm run stage -- public-apis
npm run stage -- stats
```

To reproduce a particular import, supply its full Git revision.

```sh
python3 scripts/stage.py public-apis --ref 56ee422da0666d47cd20c48d9601939e24993f1a
```

The importer resolves the default branch to a commit before fetching the README and LICENSE from that same commit. It checks the full license against the reviewed [MIT notice](https://github.com/public-apis/public-apis/blob/56ee422da0666d47cd20c48d9601939e24993f1a/LICENSE) and saves the original text in SQLite. If the notice changes, review the new license before updating the expected digest.

Only category tables with the API, description, auth, HTTPS and CORS headers contribute candidates. The importer keeps links, category names, authentication hints and line numbers. Sponsor and MCP tables are excluded. A documentation URL provides no evidence of a callable endpoint, so this import alone creates zero operations.

## Import a local catalog

Check the source’s permission and terms before exporting into a private folder. Supply a stable identifier for the source and a UTF-8 file containing the applicable license notice. The importer stores that notice verbatim. It does not determine whether a local license permits reuse.

```sh
npm run stage -- file .private/sample.jsonl --source example/catalog --license .private/LICENSE
npm run stage -- file .private/other.csv --source other --license .private/other-LICENSE
```

A CSV file uses one row per product or endpoint. Include the header row.

```csv
provider,product,version,method,path,docs,category,auth
Metro,Timetable,v1,GET,/v1/stops/{stopId},https://example.org/docs,Transport,none
Metro,Timetable,v2,GET,/v2/stops/:id,https://example.org/docs,Transport,none
```

A JSONL file uses one object per line. The optional `endpoints` array accepts method-and-path strings and objects.

```jsonl
{"provider":"Metro","product":"Timetable","endpoints":["GET /v1/stops/{id}",{"method":"GET","path":"/v2/stops/{stopId}"}]}
{"provider":"Example Library","name":"Catalog","docs":"https://example.org/catalog"}
```

Both formats require `provider` and either `product` or `name`. Other fields are optional. Supply both method and path when describing a route. Use placeholders for dynamic segments. Keep credentials, private account details and identifying information out of all fields and filenames. The importer drops URL user information, query strings and fragments and rejects common credential-bearing paths. It cannot recognize every possible secret embedded in a path or a label.

Files are hashed in chunks and parsed one row at a time. The importer rolls back a failed file in full. The same source, file bytes and license bytes produce the same revision, so rerunning an import adds no rows. New revisions keep the evidence from earlier imports.

## Inspect candidates privately

The default database is `.private/catalog.sqlite3` with owner-only permissions. Git ignores `.private/`. To use another path, append `--db /absolute/private/path/catalog.sqlite3` to each command. Inside this checkout only `.private/` is accepted. Keep the database outside all published or synced folders.

The command reports cumulative counts. `sources` counts snapshots and `evidence` counts source rows. `products` counts normalized provider and product pairs. In the GitHub catalog, provider names are inferred from documentation hosts and repository owners. Review these guesses for aliases and shared domains. Names ending in a version such as `Timetable v2` group under one product. `operations` counts methods and route patterns within a product. `variants` keeps the actual sanitized paths, versions and source rows. For the CSV example above, both paths map to one operation, `GET /{version}/stops/{id}`.

Inspect source history and locate duplicates with a read-only SQLite client.

```sh
sqlite3 -readonly .private/catalog.sqlite3 <<'SQL'
SELECT source, revision, document, sha256, imported_at FROM sources;
SELECT p.provider, p.product, count(*) AS sightings
FROM products p JOIN evidence e ON p.id = e.product_id
GROUP BY p.id HAVING count(*) > 1 ORDER BY sightings DESC LIMIT 20;
SELECT s.source, s.revision, e.line, e.listed_name, e.docs, e.category
FROM evidence e JOIN sources s ON s.id = e.source_id
ORDER BY s.id DESC, e.line LIMIT 20;
SQL
```

Before adding a listing, verify the provider’s current documentation, ongoing free access, limits, commercial terms and real endpoints. Check for an existing listing, write original copy and follow [the contribution guide](../CONTRIBUTING.md). Preserve applicable license notices when redistributing source material. The site reads reviewed files in `data/apis/` only.

## Test the importer

```sh
python3 -m unittest discover -s tests -p 'test_stage.py'
```

The tests use local fixtures and temporary databases. They do not contact GitHub.

## Review one candidate

Run `npm run stage -- next` to see the first undecided product. Pass `--after 10` to look beyond candidate 10 without changing any decisions. The preview includes up to ten evidence records and ten normalized operations. The SQLite tables retain the full history.

After checking the provider, either link to an existing reviewed slug or record why a listing should be skipped. These examples use placeholder candidate IDs. Substitute the ID and slug you reviewed.

```sh
npm run stage -- decide 123 linked --slug open-meteo
npm run stage -- decide 124 skip --reason "Trial only"
npm run stage -- decide 124 reopen
```

These commands affect the private queue only. A new product still needs its own reviewed JSON file and a maintainer-approved pull request. A linked decision requires that the corresponding JSON file already exists.
