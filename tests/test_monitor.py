"""All monitoring checks here are simulated. A stray DNS lookup fails the test."""

from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from io import StringIO
import json
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import call, patch

from ops.monitor import monitor as m


class MonitorTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "state.json"
        block = patch.object(socket, "getaddrinfo", side_effect=AssertionError("network disabled"))
        self.dns = block.start()
        self.addCleanup(block.stop)
        self.out = StringIO()
        capture = redirect_stdout(self.out)
        capture.__enter__()
        self.addCleanup(capture.__exit__, None, None, None)

    def test_only_public_docs_without_credentials(self):
        for url in (
            "http://docs.example.org/", "https://docs.example.org:80/a",
            "https://user:pass@docs.example.org/", "https://docs.example.org/a?api_key=hidden",
            "https://docs.example.org/../", "https://docs.example.org/%2e%2e/",
            "https://docs.example.org/\nHost:evil", "https://docs.example.org\\evil",
            "https://docs.internal/", "https://docs.local/", "https://docs.example.org:444/",
            "https://127.0.0.1/docs", "https://[::1]/docs", "https://[invalid/docs",
            "https://api.example.org/v1/forecast", "https://docs.example.org/v2/forecast",
            "https://docs.example.org/user.json", "https://docs.example.org/webhook/push",
            "https://docs.example.org/api_key/hidden", "https://docs.example.org/access-token/test",
        ):
            with self.subTest(url=url), self.assertRaises(m.Blocked):
                m.documentation(url)
        self.assertEqual(m.documentation("https://EXAMPLE.org/docs/start#guide"),
                         ("example.org", "/docs/start"))
        self.assertEqual(m.doc_target({"docs": "https://docs.example.org/people/alice",
                                       "endpoints": ["GET /people/{name}"]}), "")
        with self.assertRaises(m.Blocked):
            m.site_get("https://docs.example.org", "/")

    def test_rejects_non_public_and_mixed_dns(self):
        for address in ("127.0.0.1", "100.64.0.1", "169.254.169.254", "192.168.0.10",
                        "10.0.0.1", "0.0.0.0", "224.0.0.1", "192.0.0.8", "172.16.1.2",
                        "2002:7f00:1::", "64:ff9b::7f00:1", "::ffff:127.0.0.1",
                        "2001:db8::1", "::1", "fc00::1", "ff02::1", "fe80::1"):
            self.assertFalse(m.public_address(address), address)
        self.assertTrue(m.public_address("2606:4700:4700::1111"))
        self.dns.side_effect = None
        self.dns.return_value = [(socket.AF_INET, 1, 6, "", (ip, 443))
                                 for ip in ("8.8.8.8", "10.0.0.8")]
        with patch.object(socket, "socket") as create:
            self.assertEqual(list(m.check_links(["https://docs.example.org/"])), ["skipped"])
            create.assert_not_called()

    def test_tls_floor_and_identity_checks_before_handshake(self):
        with patch.object(m, "resolve", return_value=(socket.AF_INET, "8.8.8.8")), patch.object(
                socket, "socket"), patch.object(m.ssl.SSLContext, "wrap_socket",
                                               autospec=True, side_effect=m.ssl.SSLError) as wrap:
            with self.assertRaises(m.ssl.SSLError):
                m.request("docs.example.org", "/")
        context = wrap.call_args.args[0]
        self.assertGreaterEqual(context.minimum_version, m.ssl.TLSVersion.TLSv1_2)
        self.assertEqual(context.verify_mode, m.ssl.CERT_REQUIRED)
        self.assertTrue(context.check_hostname)

    def test_pins_ip_and_uses_dns_name_for_tls_and_host_without_following_redirects(self):
        self.dns.side_effect = None
        self.dns.return_value = [(socket.AF_INET, 1, 6, "", ("8.8.8.8", 443))]
        with patch.object(socket, "socket") as create, patch.object(
                m.ssl, "create_default_context") as context, patch.object(
                m.http.client, "HTTPResponse") as response:
            raw = create.return_value.__enter__.return_value
            tls = context.return_value.wrap_socket.return_value.__enter__.return_value
            tls.getpeercert.return_value = {"notAfter": "Dec 31 12:00:00 2030 GMT"}
            reply = response.return_value.__enter__.return_value
            reply.status = 302
            result = list(m.check_links(["https://docs.example.org/start#intro"]))
            self.assertEqual(result, ["review"])
            self.dns.assert_called_once_with("docs.example.org.", 443, type=socket.SOCK_STREAM,
                                             proto=socket.IPPROTO_TCP)
            raw.connect.assert_called_once_with(("8.8.8.8", 443))
            context.return_value.wrap_socket.assert_called_once_with(
                raw, server_hostname="docs.example.org")
            self.assertTrue(tls.sendall.call_args.args[0].startswith(
                b"HEAD /start HTTP/1.1\r\nHost: docs.example.org\r\n"))
            reply.read.assert_not_called()

    def test_limited_retry_no_retry_on_rate_limit_and_deduplication(self):
        one, two = "https://docs.example.org/first", "https://docs.example.org/second"
        with patch.object(m, "request", side_effect=[TimeoutError(), (429, b"", 0),
                                                     (410, b"", 0)]) as request, patch.object(
                m.time, "sleep") as sleep:
            self.assertEqual(list(m.check_links([one, one, two])), ["review", "review", "missing"])
            self.assertEqual(request.call_count, 3)
            self.assertEqual(sleep.call_count, 2)

    def test_advisory_is_bounded_and_does_not_echo_input(self):
        urls = ["https://docs.example.org/private-word", "https://docs.example.org/?key=hidden"]
        self.state.write_text(json.dumps(urls + ["https://invalid/"] * 42))
        with patch.object(m, "request", side_effect=OSError("secret details")) as request:
            m.advisory_report(self.state)
            request.assert_called_once()
        text = self.out.getvalue()
        self.assertIn("1 need review", text)
        self.assertIn("32 deferred", text)
        self.assertNotRegex(text, "hidden|private-word|secret|example")
        with patch.object(m.time, "monotonic", side_effect=[0, 36, 36]):
            self.assertEqual(list(m.check_links(urls[:1], advisory=True)), ["deferred"])

    def test_incident_state_persists_and_recovery_is_once_only(self):
        results = [False, False, True, False, False, False, False, True, True]
        with patch.object(m, "page_ok", side_effect=results), patch.object(m, "alert") as alert:
            for _ in results:
                m.run_checks("home", m.PREVIEW, False, self.state)
        self.assertEqual(alert.call_args_list, [call(f"FAILURE {m.PREVIEW} homepage"),
                                               call(f"RECOVERY {m.PREVIEW} homepage")])
        self.assertEqual(json.loads(self.state.read_text()), {"homepage": 0})

    def test_journal_only_sendmail_and_redacted_fallback(self):
        with patch.dict(m.os.environ, {"ALERT_TO": ""}), patch.object(m.subprocess, "run") as send:
            m.alert("journal")
            m.os.environ["ALERT_TO"] = "bad@example.org\nBcc: hidden@example.org"
            m.alert("bad")
            send.assert_not_called()
            m.os.environ["ALERT_TO"] = "operator@example.org"
            send.side_effect = OSError("sensitive")
            m.alert("test mail")
            self.assertEqual(send.call_args.args[0], ["/usr/sbin/sendmail", "-oi", "-t"])
            self.assertIn("To: operator@example.org\n", send.call_args.kwargs["input"])
        self.assertIn("Local mail delivery failed", self.out.getvalue())
        self.assertNotRegex(self.out.getvalue(), "example.org|sensitive")

    def test_canonical_and_daily_checks(self):
        html = (f'<head>FreeAPIList<link rel="canonical" href="{m.CANONICAL}/">'
                '<meta name="robots" content="noindex,follow"></head>')
        with patch.object(m, "site_get", return_value=(html, 0)):
            self.assertTrue(m.page_ok(m.PREVIEW, "/", False))
            self.assertFalse(m.page_ok(m.CANONICAL, "/", True))
            self.assertFalse(m.page_ok(m.PREVIEW, m.SAMPLES[0], False))
        sitemap = "<urlset>" + "".join(f"<loc>{m.CANONICAL}{p}</loc>"
                                       for p in ("/", *m.SAMPLES)) + "</urlset>"
        robots = f"User-agent: *\nAllow: /\nSitemap: {m.CANONICAL}/sitemap.xml\n"
        with patch.object(m, "site_get", side_effect=[
                (sitemap, 0), (sitemap.replace(m.CANONICAL, m.PREVIEW), 0),
                (robots, 0), (robots + "Disallow: /", 0), ("", m.time.time() + 86400)]):
            self.assertTrue(m.sitemap_ok(m.PREVIEW))
            self.assertFalse(m.sitemap_ok(m.PREVIEW))
            self.assertTrue(m.robots_ok(m.PREVIEW))
            self.assertFalse(m.robots_ok(m.PREVIEW))
            self.assertFalse(m.tls_ok(m.PREVIEW))

    def test_weekly_changes_staleness_and_preserve_last_good_baseline(self):
        today = datetime.now(timezone.utc).date()
        def entry(slug, age):
            return {"slug": slug, "reviewed": (today - timedelta(days=age)).isoformat(),
                    "docs": "https://docs.example.org/", "source": "https://api.example.org/live",
                    "endpoints": ["GET /v1/forecast"]}
        rows = [entry("open-meteo", 90), entry("github-rest", 89)]
        with patch.object(m, "site_get", side_effect=[
                (json.dumps(rows + [entry("gone", 1)]), 0),
                (json.dumps(rows + [entry("new", 1)]), 0), ("[]", 0)]), patch.object(
                m, "request", return_value=(200, b"", 0)) as request, patch.object(m, "alert"):
            m.weekly(m.PREVIEW, self.state, 90)
            first = json.loads(self.state.read_text())
            self.assertTrue(first["baseline"])
            self.assertEqual(first["added"], [])
            m.weekly(m.PREVIEW, self.state, 90)
            before = self.state.read_text()
            with self.assertRaises(ValueError):
                m.weekly(m.PREVIEW, self.state, 90)
            self.assertEqual(self.state.read_text(), before)
            self.assertEqual(request.call_args_list, [call("docs.example.org", "/")] * 2)
            report = json.loads(before)
            self.assertEqual(report["stale"], ["open-meteo"])
            self.assertEqual(report["added"], ["new"])
            self.assertEqual(report["removed"], ["gone"])
            self.assertNotIn("https://", before)
