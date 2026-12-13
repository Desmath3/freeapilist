# FreeAPIList independent monitor

Install on a separate Linux host with systemd, Python 3.9 or newer, working DNS, a current CA bundle and an accurate clock. The monitor reads the public website and writes only local state and reports. It needs no GitHub token, Railway account, database, project checkout or build environment. It never publishes, edits or removes listings.

| Timer | UTC schedule | Checks |
| --- | --- | --- |
| `home` | Every 5 minutes | Homepage status, page identity, canonical URL and indexing tag |
| `samples` | Every 15 minutes | Open-Meteo and GitHub REST detail pages, valid public JSON export containing both |
| `daily` | 03:17 | Sitemap host and sample coverage, robots directives, TLS validity and more than 14 days to expiry |
| `weekly` | Sunday 04:18 | Changes since the previous successful snapshot, review age and advisory provider documentation links |

Each availability check raises one incident on the third consecutive failure. A successful check resets the streak and sends one recovery for an open incident. Daily warnings trigger on the first failed run and clear on recovery. The monitor always writes to the system journal. Optional local sendmail receives the same incident alerts and one weekly summary. Treat service failures and missing timer runs as operational errors. A stopped host cannot alert on its own.

## Provision

1. Review the standalone Python file and five unit files from a trusted revision on a maintainer workstation. Transfer only those six files through the operator's normal secure deployment channel. Verify hashes against the reviewed copies on the workstation. Do not clone a repository on the server, check out pull requests, or download and execute updates. Repeat this review for upgrades.
2. On the server, use the reviewed staging directory for these one-time operator commands. Use a dedicated unprivileged account with no login or keys. Keep code, unit files and configuration root-owned. The service creates its private state directory.

```sh
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin freeapilist-monitor
sudo install -d -o root -g root -m 0755 /opt/freeapilist-monitor
sudo install -o root -g root -m 0644 monitor.py /opt/freeapilist-monitor/
sudo install -o root -g root -m 0644 freeapilist-monitor@.service \
  freeapilist-home.timer freeapilist-samples.timer freeapilist-daily.timer \
  freeapilist-weekly.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemd-analyze verify freeapilist-monitor@home.service freeapilist-home.timer \
  freeapilist-samples.timer freeapilist-daily.timer freeapilist-weekly.timer
```

3. The defaults work without a configuration file. For overrides, create `/etc/freeapilist-monitor.conf` owned by root with mode `0600`. Limit network access to DNS, public HTTPS and any local mail relay. Isolate the monitor from private management networks and metadata services. Do not add credentials or put personal delivery addresses into Git.

```ini
MONITOR_SITE=preview
INDEXED=false
STALE_DAYS=90
ALERT_TO=
```

Preview reads `https://freeapilist-production.up.railway.app` and expects `noindex,follow`. Canonical links and sitemaps must always use `https://freeapilist.dev`. Set `MONITOR_SITE=production` after DNS and TLS on that domain work. Change `INDEXED=true` only when indexing is enabled on the production build. Each phase has its own incident counters and baseline.

Leave `ALERT_TO` empty for journal delivery alone. An optional single recipient requires a trusted local `/usr/sbin/sendmail` compatible with the unprivileged, read-only service sandbox. The monitor passes a plain message on standard input. Mail failures leave a journal warning. Verify delivery with the weekly summary before relying on mail. Keep the sandbox in place if a privileged mail submission helper is unavailable.

4. Start the short checks once, inspect the journal, and enable the timers. The weekly run can take up to 105 minutes for links. Run it manually once to establish the first baseline and test reporting.

```sh
sudo systemctl start freeapilist-monitor@home.service freeapilist-monitor@samples.service \
  freeapilist-monitor@daily.service
sudo journalctl -u 'freeapilist-monitor@*' --since '15 minutes ago'
sudo systemctl enable --now freeapilist-home.timer freeapilist-samples.timer \
  freeapilist-daily.timer freeapilist-weekly.timer
sudo systemctl list-timers 'freeapilist-*'
sudo systemctl start --no-block freeapilist-monitor@weekly.service
```

## Review reports

Read `/var/lib/freeapilist-monitor/preview-weekly.json` or `production-weekly.json` locally. The first report establishes a baseline. Each successful report replaces it atomically. The report includes added and removed slugs, listings at least 90 days since review by default, and link status by slug. A failed catalog fetch or malformed export leaves the last snapshot intact. Check the listing's provider evidence manually before proposing any correction. The site and the monitor have no shared write access.

Only `docs` URLs recognizable as documentation or GitHub repository links are considered. Known operation paths, `source` URLs, credentials, query strings, private or mixed DNS answers and ambiguous destinations are excluded. Each request uses only HEAD over HTTPS on port 443 to a validated public address with the original TLS name and Host header. No proxy, cookies, redirects or response bodies are used for these checks. A link can be mislabeled by a contributor. Restrict the monitoring host's egress and review the URL locally before opening it.

| Status | Interpretation |
| --- | --- |
| `ok` | HEAD returned 2xx. Review terms separately. |
| `missing` | HTTP 404 or 410. Verify manually. |
| `review` | Redirects, unsupported HEAD, throttling or other HTTP status |
| `unreachable` | DNS, connection, timeout or TLS failure |
| `skipped` | Outside the accepted documentation or network policy |
| `deferred` | Time or input budget exhausted |

Provider checks run sequentially, at least two seconds between request starts, with a five-second deadline and at most one retry for a transport error in the weekly task. No HTTP error is retried. The public site checks use 12-second deadlines and cap the JSON export and sitemap at 8 MiB.

## Pull request advisory and offline tests

Use a trusted base copy of `monitor.py` in a clean job with no credentials. Supply a local JSON array of documentation URL strings in the desired order. Exclude example operations and pricing or evidence URLs. The command emits Markdown counts and one-based positions for manual review. It never prints input URLs. Input is limited to 64 KiB and 12 entries, with a 38-second request budget and no retries. Run with an outer 45-second timeout for an independent wall-clock limit. Findings remain advisory.

```sh
python3 -I -B ops/monitor/monitor.py --advisory /path/to/documentation-links.json
python3 -B -m unittest discover -s tests -p 'test_monitor*.py' -v
```

Tests simulate DNS, TLS, HTTP, incident state, mail and the weekly reports. They do not send requests or email.
