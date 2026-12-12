import io
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "stage.py"


class StagingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.db = self.folder / "import.sqlite3"
        self.license = self.folder / "LICENSE"
        self.license.write_text("Copyright 2026 Fixture\nShare with credit.\n")

    def run_stage(self, *args, ok=True):
        result = subprocess.run(
            [sys.executable, str(SCRIPT), *args, "--db", str(self.db)],
            capture_output=True, text=True, cwd=self.folder,
        )
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)
        self.assertNotEqual(result.returncode, 0)
        return result.stderr

    def load(self, name, contents, source="demo", ok=True):
        path = self.folder / name
        path.write_text(contents)
        return self.run_stage("file", str(path), "--source", source,
                              "--license", str(self.license), ok=ok)

    def query(self, sql):
        db = sqlite3.connect(str(self.db))
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()

    def test_queue_decisions_stay_private_and_are_reversible(self):
        self.load("entries.csv", "provider,product,docs\nAcme,Forecast,https://example.org/docs\nX,Demo,\n")
        one = self.run_stage("next")["candidate"]
        self.assertEqual(one["product"], "Forecast")
        self.assertEqual(one["evidence"][0]["docs"], "https://example.org/docs")
        self.run_stage("decide", "1", "linked", "--slug", "invalid-id", ok=False)
        self.run_stage("decide", "1", "linked", "--slug", "open-meteo")
        self.assertEqual(self.run_stage("next")["candidate"]["product"], "Demo")
        self.run_stage("decide", "2", "skip", "--reason", "No recurring plan")
        self.assertIsNone(self.run_stage("next")["candidate"])
        self.run_stage("decide", "1", "reopen")
        self.assertEqual(self.run_stage("next")["candidate"]["id"], 1)
        self.run_stage("decide", "9", "skip", ok=False)

    def test_versions_methods_and_aliases_do_not_multiply_products(self):
        records = [
            dict(provider="Acme", product="Trains v1", method="get",
                 path="https://user:secret@sample.test//v1/stops/:id/?token=secret#x"),
            dict(provider="ACME", name="Trains V2", endpoints=[
                "GET /v2/stops/{stop_id}", {"method": "POST", "path": "/v2/stops/{id}"}]),
            dict(provider="Acme", product="Buses", docs="https://demo.test/bus?key=secret"),
            dict(provider="Other", product="Trains"),
        ]
        body = "\n".join(map(json.dumps, records))
        for _ in range(2):
            self.load("one.jsonl", body)
        self.assertEqual(self.run_stage("stats")["products"], 3)
        self.assertEqual(self.query("select method,path from operations order by method"),
                         [("GET", "/{version}/stops/{id}"), ("POST", "/{version}/stops/{id}")])
        self.assertEqual(self.query("select distinct version from variants order by version"),
                         [("v1",), ("v2",)])
        self.assertEqual(self.query("select count(*) from evidence"), [(4,)])
        self.assertNotIn(b"secret", self.db.read_bytes())

    def test_csv_keeps_independent_sources_and_exact_licenses(self):
        csv = 'provider,product,version,method,path\n"Road, Inc",Bus,2024,GET,/stops\n'
        self.load("demo.csv", csv)
        self.load("demo.csv", csv, "second")
        self.assertEqual(self.query("select count(*) from products"), [(1,)])
        self.assertEqual(self.query("select count(*) from operations"), [(1,)])
        self.assertEqual(self.query("select source,line,license_text from sources "
                                    "join evidence on sources.id=evidence.source_id order by source"),
                         [(key, 2, self.license.read_text()) for key in ("demo", "second")])
        self.assertEqual(self.query("select distinct version from variants"), [("2024",)])
        self.assertEqual(self.db.stat().st_mode & 0o077, 0)

    def test_bad_input_rolls_back_the_entire_source(self):
        self.load("one.csv", "provider,product\nA,Good\n")
        before = self.run_stage("stats")
        body = "provider,product,method,path\nB,Good,GET,/hi\nB,Bad,OTHER,/secret\n"
        self.assertIn("line 3", self.load("two.csv", body, ok=False))
        self.assertEqual(self.run_stage("stats"), before)
        self.load("bad.jsonl", "[]\n", ok=False)
        self.load("bad.jsonl", '{"provider":"x"}\n', ok=False)
        self.load("empty.csv", "provider,product\n", ok=False)
        self.assertEqual(self.run_stage("stats"), before)

    def test_rejects_database_in_public_or_tracked_tree(self):
        for parent in [ROOT / "public", ROOT / "data" / "apis", ROOT]:
            self.db = parent / (self.folder.name + ".sqlite3")
            self.assertIn(".private", self.run_stage("stats", ok=False))
            self.assertFalse(self.db.exists())

    def test_readme_only_takes_api_tables_and_never_invents_routes(self):
        from scripts import stage
        rows = list(stage.readme(io.StringIO(
            "### Promotions\n| API | Description | Call this API |\n"
            "| [Ad](https://ad.test) | text | action |\n"
            "### Science\nAPI | Description | Auth | HTTPS | CORS\n"
            "|:---|:---|:---|:---|:---|\n"
            "| [Sky](https://docs.sky.test/guide?token=secret) | text | No | Yes | No |\n"
            "### Transit\n| API | Description | Auth | HTTPS | CORS |\n"
            "|:---|:---|:---|:---|:---|\n"
            "| [Rail](https://github.com/team/rail) | text | `apiKey` | Yes | No | |\n"
        )))
        self.assertEqual([(n, r["provider"], r["category"]) for n, r in rows],
                         [(7, "sky.test", "Science"), (11, "github.com/team", "Transit")])
        self.assertTrue(all("endpoints" not in r for _, r in rows))

    def test_license_change_blocks_builtin_import(self):
        from scripts import stage
        with self.assertRaises(ValueError):
            stage.check_public_license(b"MIT License\nChanged terms")

    def test_safe_encoded_documentation_paths_retain_spaces(self):
        url = "https://github.com/org/docs/blob/main/Example%20Guide.md"
        self.load("docs.csv", f"provider,product,docs\nOrg,Demo,{url}?key=secret\n")
        self.assertEqual(self.query("select docs from evidence"), [(url,)])

    def test_existing_unrelated_file_is_not_modified(self):
        self.db.write_bytes(b"Unrelated file")
        self.db.chmod(0o644)
        self.run_stage("stats", ok=False)
        self.assertEqual(self.db.read_bytes(), b"Unrelated file")
        self.assertEqual(self.db.stat().st_mode & 0o777, 0o644)

    def test_sensitive_paths_do_not_enter_the_database(self):
        self.load("base.csv", "provider,product\nDemo,Valid\n")
        for path in ["/key/secret", "/users/token=secret", "data:text/plain,secret",
                     "/items/%3Fapi_key%3Dsecret", "/test/../secret"]:
            self.load("bad.jsonl", json.dumps(dict(provider="X", product="Y",
                      method="GET", path=path)), ok=False)
        self.assertNotIn(b"secret", self.db.read_bytes())


if __name__ == "__main__":
    unittest.main()
