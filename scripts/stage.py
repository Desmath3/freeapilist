"""Import a single catalog into private SQLite tables for later manual review."""

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import sqlite3
import sys
import unicodedata
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = ROOT / ".private"
UPSTREAM = "public-apis/public-apis"
# Pin the reviewed license text. A changed notice or terms requires a new review.
MIT_SHA256 = "07704fa08e479d81930b0ad53c7c1d634c766736d27f725044949f982c1c9447"
VERSION = re.compile(r"v\d+(?:\.\d+)*(?:(?:alpha|beta|rc)\d*)?", re.I)
METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"}

SCHEMA = """
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY, source TEXT NOT NULL, revision TEXT NOT NULL,
    document TEXT NOT NULL, sha256 TEXT NOT NULL, license_text TEXT NOT NULL,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (source, revision)
);
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY, provider TEXT NOT NULL, product TEXT NOT NULL,
    provider_key TEXT NOT NULL, product_key TEXT NOT NULL,
    UNIQUE (provider_key, product_key)
);
CREATE TABLE IF NOT EXISTS evidence (
    source_id INTEGER NOT NULL REFERENCES sources, line INTEGER NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products, listed_name TEXT NOT NULL,
    docs TEXT NOT NULL, category TEXT NOT NULL, auth_hint TEXT NOT NULL,
    version TEXT NOT NULL, PRIMARY KEY (source_id, line)
);
CREATE TABLE IF NOT EXISTS operations (
    id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products,
    method TEXT NOT NULL, path TEXT NOT NULL, UNIQUE (product_id, method, path)
);
CREATE TABLE IF NOT EXISTS variants (
    source_id INTEGER NOT NULL, line INTEGER NOT NULL,
    operation_id INTEGER NOT NULL REFERENCES operations, path TEXT NOT NULL,
    version TEXT NOT NULL, PRIMARY KEY (source_id, line, operation_id, path, version),
    FOREIGN KEY (source_id, line) REFERENCES evidence
);
CREATE INDEX IF NOT EXISTS evidence_product ON evidence(product_id);
CREATE TABLE IF NOT EXISTS decisions (
    product_id INTEGER PRIMARY KEY REFERENCES products,
    status TEXT NOT NULL CHECK(status IN ('linked', 'skip')),
    slug TEXT NOT NULL, reason TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""


def connect(path):
    if path.is_symlink():
        raise ValueError("refusing a symbolic link for the database")
    path = path.expanduser().resolve()
    if path == ROOT or (ROOT in path.parents and PRIVATE not in path.parents):
        raise ValueError("keep the database in .private/ or outside this repository")
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.exists() and (not path.is_file() or path.stat().st_nlink != 1):
        raise ValueError("database must be a regular private file")
    if not path.exists():
        path.touch(mode=0o600, exist_ok=False)
    existing = path.stat().st_size > 0
    db = sqlite3.connect(str(path))
    try:
        if existing:
            names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"sources", "products", "evidence", "operations", "variants"} <= names:
                raise ValueError("not a staging database")
        path.chmod(0o600)
        db.executescript(SCHEMA)
    except Exception:
        db.close()
        raise
    return db


def field(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("expected a short text field")
    return " ".join(value.split())


def identity(value):
    value = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.findall(r"[\w+#]+", value))


def clean_url(value, path_only=False):
    """Discard credentials, query and fragment before storing any URL."""
    value = field(value)
    if not value and not path_only:
        return ""
    parsed = urlsplit(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        if not (path_only and value.startswith("/") and not parsed.scheme):
            raise ValueError("expected an HTTP(S) URL or absolute endpoint path")
    path = re.sub(r"/+", "/", parsed.path or "/")
    decoded = unquote(path)
    if (re.search(r"[?#\\\x00-\x1f]", decoded) or re.search(r"\s", path)
            or ".." in decoded.split("/")
            or re.search(r"/(?:api[-_]?key|key|token|access[-_]?token|secret|password|authorization)(?:[=/;]|$)", decoded, re.I)):
        raise ValueError("unsafe path, use a template without credentials")
    if path_only:
        return path.rstrip("/") or "/"
    host = parsed.netloc.rsplit("@", 1)[-1].lower()
    if re.search(r"[\s\\]", host):
        raise ValueError("invalid documentation host")
    return parsed.scheme + "://" + host + path


def provider_from_docs(url):
    parsed = urlsplit(url)
    host = re.sub(r"^(?:(?:www|docs|api|developer|developers)\.)+", "", parsed.hostname)
    if host in {"github.com", "gitlab.com", "bitbucket.org"}:
        owner = parsed.path.strip("/").split("/")[0]
        if owner:
            return host + "/" + owner
    return host


def readme(lines):
    """Only read the five-column API tables, skipping sponsor and MCP tables."""
    section = ""
    active = False
    for n, line in enumerate(lines, 1):
        line = line.strip()
        if line.startswith("#"):
            section = line[4:].strip() if line.startswith("### ") else ""
            active = False
        elif section and [s.strip() for s in line.strip("|").split("|")] == [
                "API", "Description", "Auth", "HTTPS", "CORS"]:
            active = True
        elif active and line.startswith("|"):
            if re.match(r"^\|\s*:?-", line):
                continue
            match = re.match(r"^\|\s*\[([^\]]+)\]\(\s*(https?://.+?)\s*\)\s*\|(.*)", line)
            if not match:
                raise ValueError(f"unexpected API table row at line {n}")
            name, link, rest = match.groups()
            docs = clean_url(link)
            columns = re.split(r"(?<!\\)\|", rest)
            if len(columns) < 4:
                raise ValueError(f"incomplete API table row at line {n}")
            yield n, {"product": name, "provider": provider_from_docs(docs), "docs": docs,
                      "category": section, "auth": columns[1].strip(" `")}
        elif not line:
            active = False


def local_rows(stream, kind):
    if kind == ".csv":
        reader = csv.DictReader(stream, strict=True)
        for row in reader:
            if None in row:
                raise ValueError(f"extra CSV columns at line {reader.line_num}")
            yield reader.line_num, row
    else:
        for n, line in enumerate(stream, 1):
            if not line.strip():
                continue
            try:
                yield n, json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f"invalid JSON at line {n}") from error


def operation(endpoint, version):
    if isinstance(endpoint, str):
        method, path = endpoint.strip().split(None, 1)
    elif isinstance(endpoint, dict):
        method, path = endpoint.get("method"), endpoint.get("path")
        version = field(endpoint.get("version") or version)
    else:
        raise ValueError("expected a method and path")
    method = field(method).upper()
    if method not in METHODS:
        raise ValueError("invalid HTTP method")
    path = clean_url(path, path_only=True)
    parts = path.split("/")
    for i, part in enumerate(parts):
        if VERSION.fullmatch(part):
            version = version or part.lower()
            parts[i] = "{version}"
        elif re.fullmatch(r":\w+|\{[^/{}]+\}|<[^/<>]+>", part):
            parts[i] = "{id}"
    return method, "/".join(parts), path, version


def save_row(db, source_id, n, row):
    if not isinstance(row, dict):
        raise ValueError("expected an object")
    provider = field(row.get("provider"))
    listed = field(row.get("product") or row.get("name"))
    name = re.sub(r"[\s_-]+(" + VERSION.pattern + r")$", "", listed, flags=re.I)
    version = field(row.get("version") or listed[len(name):].strip(" _-")).lower()
    keys = identity(provider), identity(name)
    if not all(keys):
        raise ValueError("provider and product are required")
    db.execute("INSERT OR IGNORE INTO products VALUES(NULL,?,?,?,?)", (provider, name, *keys))
    pid = db.execute("SELECT id FROM products WHERE provider_key=? AND product_key=?", keys).fetchone()[0]
    db.execute("INSERT INTO evidence VALUES(?,?,?,?,?,?,?,?)", (
        source_id, n, pid, listed, clean_url(row.get("docs") or ""),
        field(row.get("category") or ""), field(row.get("auth") or ""), version))
    endpoints = row.get("endpoints", [])
    if not isinstance(endpoints, list):
        raise ValueError("endpoints must be a list")
    if row.get("method") or row.get("path"):
        endpoints = [row, *endpoints]
    for endpoint in endpoints:
        method, group, path, variant = operation(endpoint, version)
        key = pid, method, group
        db.execute("INSERT OR IGNORE INTO operations VALUES(NULL,?,?,?)", key)
        oid = db.execute("SELECT id FROM operations WHERE product_id=? AND method=? AND path=?", key).fetchone()[0]
        db.execute("INSERT OR IGNORE INTO variants VALUES(?,?,?,?,?)", (source_id, n, oid, path, variant))


def check_public_license(data):
    if hashlib.sha256(data).hexdigest() != MIT_SHA256:
        raise ValueError("upstream LICENSE changed, review it before importing")


def fetch(url):
    request = Request(url, headers={"User-Agent": "FreeAPIList-private-catalog-import"})
    return urlopen(request, timeout=45)


def ingest(db, source, revision, document, license_bytes, stream, kind):
    if not license_bytes.strip():
        raise ValueError("a license notice is required")
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    stream.seek(0)
    revision = revision or hashlib.sha256(digest.digest() + license_bytes).hexdigest()
    with db:
        insert = db.execute("INSERT OR IGNORE INTO sources "
                            "(source,revision,document,sha256,license_text) VALUES(?,?,?,?,?)",
                            (source, revision, document, digest.hexdigest(), license_bytes.decode("utf-8")))
        if not insert.rowcount:
            return {"source": source, "revision": revision, "added_rows": 0}
        count = 0
        text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
        rows = readme(text) if kind == ".md" else local_rows(text, kind)
        for n, row in rows:
            try:
                save_row(db, insert.lastrowid, n, row)
            except ValueError as error:
                raise ValueError(f"line {n}: {error}") from error
            count += 1
        if not count:
            raise ValueError("no valid catalog records found")
    return {"source": source, "revision": revision, "added_rows": count}


def public_apis(db, revision):
    if not revision:
        with fetch(f"https://api.github.com/repos/{UPSTREAM}/commits/master") as res:
            revision = json.load(res)["sha"]
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("expected a full lowercase Git commit SHA")
    base = f"https://raw.githubusercontent.com/{UPSTREAM}/{revision}/"
    with fetch(base + "LICENSE") as res:
        license_bytes = res.read(65537)
    check_public_license(license_bytes)
    with fetch(base + "README.md") as res:
        data = res.read(16 * 1024 * 1024 + 1)
    if len(data) > 16 * 1024 * 1024:
        raise ValueError("README exceeds 16 MiB")
    return ingest(db, UPSTREAM, revision, base + "README.md", license_bytes, io.BytesIO(data), ".md")


def local(db, args):
    if not re.fullmatch(r"[\w.-]+(?:/[\w.-]+)*", args.source) or args.source.casefold() == UPSTREAM:
        raise ValueError("choose a distinct short source ID")
    kind = args.path.suffix.lower()
    if kind not in {".jsonl", ".csv"}:
        raise ValueError("use a .jsonl or .csv file")
    with args.path.open("rb") as stream:
        return ingest(db, args.source, None, args.path.name, args.license.read_bytes(), stream, kind)


def next_candidate(db, after):
    row = db.execute("""
        SELECT p.id, p.provider, p.product FROM products p
        LEFT JOIN decisions d ON d.product_id=p.id
        WHERE d.product_id IS NULL AND p.id > ? ORDER BY p.id LIMIT 1
    """, (after,)).fetchone()
    if not row:
        return None
    evidence = db.execute("""
        SELECT s.source, s.revision, e.line, e.docs, e.category, e.auth_hint
        FROM evidence e JOIN sources s ON s.id=e.source_id
        WHERE e.product_id=? ORDER BY e.source_id DESC, e.line LIMIT 10
    """, (row[0],))
    fields = ("source", "revision", "line", "docs", "category", "auth_hint")
    operations = db.execute("""
        SELECT method, path FROM operations WHERE product_id=? ORDER BY id LIMIT 10
    """, (row[0],))
    return {"id": row[0], "provider": row[1], "product": row[2],
            "evidence": [dict(zip(fields, item)) for item in evidence],
            "operations": [" ".join(item) for item in operations]}


def decide(db, args):
    if not db.execute("SELECT 1 FROM products WHERE id=?", (args.id,)).fetchone():
        raise ValueError("candidate not found")
    if args.status == "linked":
        if (not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", args.slug)
                or not (ROOT / "data" / "apis" / (args.slug + ".json")).is_file()):
            raise ValueError("provide --slug for an existing reviewed product")
    elif args.slug:
        raise ValueError("only linked candidates can have a catalog slug")
    with db:
        if args.status == "reopen":
            db.execute("DELETE FROM decisions WHERE product_id=?", (args.id,))
        else:
            db.execute("""INSERT OR REPLACE INTO decisions (product_id,status,slug,reason)
                          VALUES (?,?,?,?)""", (args.id, args.status, args.slug, field(args.reason)))
    return {"id": args.id, "decision": args.status}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--db", type=Path, default=PRIVATE / "catalog.sqlite3")
    public = commands.add_parser("public-apis", parents=[common], help="fetch public-apis/public-apis")
    public.add_argument("--ref", help="full commit SHA, defaults to current master")
    file = commands.add_parser("file", parents=[common], help="stage one UTF-8 CSV or JSONL file")
    file.add_argument("path", type=Path)
    file.add_argument("--source", required=True)
    file.add_argument("--license", required=True, type=Path)
    commands.add_parser("stats", parents=[common], help="report private database totals")
    upcoming = commands.add_parser("next", parents=[common], help="show one undecided product")
    upcoming.add_argument("--after", type=int, default=0)
    decision = commands.add_parser("decide", parents=[common], help="record a private review decision")
    decision.add_argument("id", type=int)
    decision.add_argument("status", choices=["linked", "skip", "reopen"])
    decision.add_argument("--slug", default="")
    decision.add_argument("--reason", default="")
    args = parser.parse_args()
    try:
        db = connect(args.db)
        try:
            result = {}
            if args.command == "public-apis":
                result = public_apis(db, args.ref)
            elif args.command == "file":
                result = local(db, args)
            elif args.command == "next":
                result = {"candidate": next_candidate(db, args.after)}
            elif args.command == "decide":
                result = decide(db, args)
            for table in ("sources", "products", "evidence", "operations", "variants"):
                result[table] = db.execute("SELECT count(*) FROM " + table).fetchone()[0]
            print(json.dumps(result, sort_keys=True))
        finally:
            db.close()
    except (ValueError, OSError, csv.Error, sqlite3.Error, KeyError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
