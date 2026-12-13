"""Independent, read-only FreeAPIList checks. Standard library, POSIX, Python 3.9+."""

import argparse
from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime, timezone
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import socket
import ssl
import subprocess
import sys
import time
from urllib.parse import urlsplit

CANONICAL = "https://freeapilist.dev"
PREVIEW = "https://freeapilist-production.up.railway.app"
SAMPLES = ("/api/open-meteo/", "/api/github-rest/")
EXPORT = "/api/v1/apis.json"
STATE = Path("/var/lib/freeapilist-monitor")
MAX_CATALOG = 8 * 1024 * 1024
MAX_INPUT = 64 * 1024
MAX_LINKS = 12
DOC_LABELS = {"docs", "doc", "documentation", "developer", "developers", "guide", "guides",
              "reference", "api-docs", "manual", "help"}
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
SENSITIVE = re.compile(
    r"(?:^|[./_-])(?:api[-_]?key|access[-_]?key|(?:access[-_]?)?token|secret|password|"
    r"bearer|credential|session|signature|webhooks?|callback|login|logout|oauth2?)(?:[./_-]|$)"
)


class Blocked(Exception):
    """Unsupported destination. Never include the submitted address in errors."""


def documentation(url):
    # Accept a narrow subset. A provider's source can itself be a live API call.
    if (not isinstance(url, str) or not 1 <= len(url) <= 1024 or not url.isascii()
            or re.search(r"[\x00-\x20\x7f@?%\\]", url)):
        raise Blocked
    try:
        u = urlsplit(url)
        host = u.hostname or ""
    except ValueError:
        raise Blocked from None
    if (u.scheme != "https" or u.netloc.lower() not in (host, host + ":443")
            or len(host) > 253 or not HOST.fullmatch(host)
            or host.split(".")[-1] in {"localhost", "local", "internal", "home", "lan",
                                      "corp", "onion", "invalid", "test", "example", "arpa"}):
        raise Blocked
    path = u.path or "/"
    parts = path.lower().strip("/").split("/")
    if (not re.fullmatch(r"/[a-zA-Z0-9._~/-]*", path) or "//" in path
            or set(parts) & {".", "..", "auth", "graphql"}
            or SENSITIVE.search(host + path.lower()) or re.search(r"[a-zA-Z0-9]{32,}", path)
            or any(re.fullmatch(r"v[0-9]+(?:\.[0-9]+)*", p) for p in parts)
            or re.search(r"\.(?:json|xml|csv|ya?ml|zip|gz|js|txt)$", parts[-1])):
        raise Blocked
    if (host.split(".")[0] not in DOC_LABELS and parts[0] not in DOC_LABELS
            and not (host == "github.com" and len(parts) == 2)):
        raise Blocked
    return host, path


def public_address(address):
    ip = ipaddress.ip_address(address)
    if not ip.is_global or ip.is_reserved or ip.is_multicast or ip.is_loopback or ip.is_link_local:
        return False
    # Exclude transition, translation, special-use and documentation ranges even
    # on older Python versions with earlier versions of the address registries.
    if ip.version == 6:
        return (ip in ipaddress.ip_network("2000::/3")
                and not any(ip in ipaddress.ip_network(net)
                            for net in ("2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20")))
    return not any(ip in ipaddress.ip_network(net) for net in ("192.0.0.0/24", "192.88.99.0/24"))


def resolve(host):
    answers = socket.getaddrinfo(host + ".", 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
    if not answers:
        raise OSError
    # Reject mixed public/private responses, including scoped IPv6 addresses.
    for family, _, _, _, addr in answers:
        if (family not in (socket.AF_INET, socket.AF_INET6) or "%" in addr[0]
                or (family == socket.AF_INET6 and addr[3]) or not public_address(addr[0])):
            raise Blocked
    family, _, _, _, addr = min(answers, key=lambda answer: answer[0] != socket.AF_INET)
    return family, str(ipaddress.ip_address(addr[0]))


@contextmanager
def deadline(seconds):
    # Socket timeouts alone do not bound DNS resolution or trickle responses.
    def expire(*_):
        raise TimeoutError

    previous = signal.signal(signal.SIGALRM, expire)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def request(host, path, *, limit=0, timeout=5):
    """HEAD with no body for contributed links. GET only for our own fixed routes."""
    method = "GET" if limit else "HEAD"
    with deadline(timeout):
        family, address = resolve(host)
        context = ssl.create_default_context()
        # Older supported runtimes can still negotiate TLS 1.0 by default.
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        with socket.socket(family, socket.SOCK_STREAM) as raw:
            raw.settimeout(timeout)
            raw.connect((address, 443))  # numeric, previously validated, no second resolution
            with context.wrap_socket(raw, server_hostname=host) as tls:
                expires = ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"])
                tls.sendall((f"{method} {path} HTTP/1.1\r\nHost: {host}\r\n"
                             "User-Agent: FreeAPIList-link-check/1.0 (+https://freeapilist.dev/)\r\n"
                             "Connection: close\r\nAccept-Encoding: identity\r\n\r\n").encode("ascii"))
                with http.client.HTTPResponse(tls, method=method) as response:
                    response.begin()
                    body = response.read(limit) if limit else b""
                    return response.status, body, expires


def check_links(urls, *, advisory=False):
    """Sequential, at most one request per two seconds including transport retries."""
    stop = time.monotonic() + (38 if advisory else 105 * 60)
    next_request = 0
    cache = {}
    for url in urls:
        try:
            target = documentation(url)
        except Blocked:
            yield "skipped"
            continue
        if target not in cache:
            outcome = "deferred"
            for _ in range(1 if advisory else 2):
                delay = max(0, next_request - time.monotonic())
                if time.monotonic() + delay + 5 >= stop:
                    break
                if delay:
                    time.sleep(delay)
                next_request = time.monotonic() + 2
                try:
                    code, _, _ = request(*target)
                except Blocked:
                    outcome = "skipped"
                except (OSError, http.client.HTTPException, ValueError, KeyError):
                    outcome = "unreachable"
                    continue
                else:
                    if 200 <= code < 300:
                        outcome = "ok"
                    elif code in (404, 410):
                        outcome = "missing"
                    else:
                        outcome = "review"  # redirects, rate limits, HEAD denied, server errors
                break
            cache[target] = outcome
        yield cache[target]


def advisory_report(path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT:
        raise ValueError
    urls = json.loads(raw)
    if not isinstance(urls, list) or not all(isinstance(u, str) for u in urls):
        raise ValueError
    results = list(check_links(urls[:MAX_LINKS], advisory=True))
    counts = Counter(results)
    counts["deferred"] += max(0, len(urls) - MAX_LINKS)
    print("**Documentation links (advisory)**")
    print()
    print(f"{counts['ok']} reachable, {counts['missing']} returned 404/410, "
          f"{counts['review'] + counts['unreachable']} need review, "
          f"{counts['skipped']} skipped, {counts['deferred']} deferred.")
    flagged = [str(i) for i, status in enumerate(results, 1)
               if status in {"missing", "review", "unreachable"}]
    if flagged:
        print("Review input positions " + ", ".join(flagged) + " manually.")
    print("A HEAD response cannot verify the free plan.")


def site_get(origin, path, limit=65536):
    if origin not in (PREVIEW, CANONICAL) or path not in ("/", "/sitemap.xml", "/robots.txt",
                                                          EXPORT, *SAMPLES):
        raise Blocked
    status, body, expiry = request(urlsplit(origin).hostname, path, limit=limit, timeout=12)
    if status != 200:
        raise ValueError
    return body.decode("utf-8", errors="replace"), expiry


def catalog(origin):
    body, _ = site_get(origin, EXPORT, MAX_CATALOG + 1)
    if len(body.encode("utf-8")) > MAX_CATALOG:
        raise ValueError
    rows = json.loads(body)
    if not isinstance(rows, list) or not 0 < len(rows) <= 20000:
        raise ValueError
    entries = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError
        slug = row.get("slug")
        if (not isinstance(slug, str) or len(slug) > 150 or not SLUG.fullmatch(slug)
                or slug in entries or not isinstance(row.get("docs"), str)):
            raise ValueError
        date.fromisoformat(row["reviewed"])
        entries[slug] = row
    if any(path.split("/")[2] not in entries for path in SAMPLES):
        raise ValueError
    return entries


def page_ok(origin, path, indexed):
    html, _ = site_get(origin, path)
    head = html.partition("</head>")[0]
    robots = "index,follow" if indexed else "noindex,follow"
    return ("FreeAPIList" in head and "</head>" in html
            and f'rel="canonical" href="{CANONICAL}{path}"' in head
            and f'name="robots" content="{robots}"' in head)


def sitemap_ok(origin):
    xml, _ = site_get(origin, "/sitemap.xml", MAX_CATALOG)
    locations = re.findall(r"<loc>([^<]+)</loc>", xml)
    return (xml.rstrip().endswith("</urlset>")
            and all(url.startswith(CANONICAL + "/") for url in locations)
            and all(CANONICAL + path in locations for path in ("/", *SAMPLES)))


def robots_ok(origin):
    body, _ = site_get(origin, "/robots.txt")
    lines = {line.strip() for line in body.splitlines()}
    return ({"User-agent: *", "Allow: /", "Sitemap: " + CANONICAL + "/sitemap.xml"} <= lines
            and not any(re.match(r"disallow:\s*/", line, re.I) for line in lines))


def tls_ok(origin):
    _, expiry = site_get(origin, "/", 1)
    return expiry - time.time() > 14 * 86400


def save(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, sort_keys=True) + "\n", encoding="utf-8")
    temp.replace(path)


def alert(message):
    # Only fixed check labels and integer aggregates reach logs or mail.
    print(message, flush=True)
    address = os.getenv("ALERT_TO", "")
    if not address:
        return
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}@[a-zA-Z0-9.-]{1,253}", address):
        print("Invalid alert recipient. Journal delivery only.", flush=True)
        return
    mail = f"To: {address}\nSubject: FreeAPIList monitor\n\n{message}\n"
    try:
        subprocess.run(["/usr/sbin/sendmail", "-oi", "-t"], input=mail, text=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True,
                       timeout=10, env={"PATH": "/usr/bin:/bin"})
    except (OSError, subprocess.SubprocessError):
        print("Local mail delivery failed. See journal alert.", flush=True)


def incident(previous, success, threshold=3):
    count = 0 if success else min(previous + 1, threshold)
    if previous < threshold and count == threshold:
        return count, "FAILURE"
    if previous == threshold and success:
        return count, "RECOVERY"
    return count, None


def checks(job, origin, indexed):
    if job == "home":
        return {"homepage": lambda: page_ok(origin, "/", indexed)}
    if job == "samples":
        return {
            "Open-Meteo": lambda: page_ok(origin, SAMPLES[0], indexed),
            "GitHub REST": lambda: page_ok(origin, SAMPLES[1], indexed),
            "catalog JSON": lambda: bool(catalog(origin)),
        }
    return {"sitemap": lambda: sitemap_ok(origin), "robots": lambda: robots_ok(origin),
            "TLS expiry within 14 days or invalid": lambda: tls_ok(origin)}


def run_checks(job, origin, indexed, path):
    counts = json.loads(path.read_text()) if path.exists() else {}
    for label, check in checks(job, origin, indexed).items():
        try:
            ok = check()
        except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, RecursionError):
            ok = False
        count, event = incident(counts.get(label, 0), ok, 1 if job == "daily" else 3)
        counts[label] = count
        save(path, counts)
        print(f"{label} {'ok' if ok else 'failed'}")
        if event:
            alert(f"{event} {origin} {label}")


def doc_target(row):
    """Skip known API operations even if the catalog also calls them docs."""
    try:
        _, path = documentation(row["docs"])
    except Blocked:
        return ""
    parts = path.strip("/").lower().split("/")
    for operation in row.get("endpoints", []):
        pattern = operation.partition(" ")[2].strip("/").lower().split("/")
        if len(pattern) == len(parts) and all(
                a == b or re.search(r"[{:*]", a) for a, b in zip(pattern, parts)):
            return ""
    return row["docs"]


def weekly(origin, path, stale_days):
    entries = catalog(origin)
    previous = json.loads(path.read_text()) if path.exists() else None
    current = set(entries)
    last = set(previous["slugs"]) if previous else current
    today = datetime.now(timezone.utc).date()
    stale = sorted(slug for slug, row in entries.items()
                   if (today - date.fromisoformat(row["reviewed"])).days >= stale_days)
    statuses = check_links(doc_target(row) for row in entries.values())
    links = dict(zip(entries, statuses))
    report = {"date": today.isoformat(), "slugs": sorted(current), "baseline": previous is None,
              "added": sorted(current - last), "removed": sorted(last - current),
              "stale_days": stale_days, "stale": stale, "docs": links}
    save(path, report)
    counts = Counter(links.values())
    change = ("initial baseline" if previous is None
              else f"{len(report['added'])} added, {len(report['removed'])} removed")
    alert(f"Weekly {origin} {len(entries)} APIs, {change}, {len(stale)} stale. "
          f"Docs: {counts['ok']} reachable, {counts['missing']} missing, "
          f"{counts['unreachable'] + counts['review']} to review, "
          f"{counts['skipped']} skipped, {counts['deferred']} deferred.")


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--advisory", type=Path)
    mode.add_argument("--job", choices=("home", "samples", "daily", "weekly"))
    args = parser.parse_args()
    if args.advisory:
        try:
            advisory_report(args.advisory)
        except Exception:
            print("**Documentation links (advisory)** — unavailable. Review manually.")
        return 0
    os.umask(0o077)
    try:
        if os.geteuid() == 0:
            raise ValueError
        phase = os.getenv("MONITOR_SITE", "preview")
        origin = {"preview": PREVIEW, "production": CANONICAL}[phase]
        indexed = {"false": False, "true": True}[os.getenv("INDEXED", "false")]
        if phase == "preview" and indexed:
            raise ValueError
        path = STATE / f"{phase}-{args.job}.json"
        if args.job == "weekly":
            days = int(os.getenv("STALE_DAYS", "90"))
            if not 1 <= days <= 3650:
                raise ValueError
            weekly(origin, path, days)
        else:
            run_checks(args.job, origin, indexed, path)
    except Exception:
        alert(f"Monitor job {args.job} failed. Check configuration, catalog and state directory.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
