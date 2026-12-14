import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import server


class UsageTest(unittest.TestCase):
    def test_codex_windows(self):
        result = server.normalize("chatgpt", {"plan": "pro", "limits": [{"name": "Codex", "primary_window": {"used_percent": 0, "duration_minutes": 10080}, "secondary_window": {"used_percent": 71.2, "duration_minutes": 300}}]})
        self.assertEqual([(w["label"], w["used"]) for w in result["windows"]], [("Weekly", 0), ("5-hour", 71.2)])

    def test_claude_and_scoped(self):
        result = server.normalize("claude-bin", {"rate_limits": {"five_hour": {"utilization": 2}, "seven_day": {"utilization": 17}, "model_scoped": [{"display_name": "Fable", "utilization": 0}]}})
        self.assertEqual([w["used"] for w in result["windows"]], [2, 17, 0])

    def test_agy_groups(self):
        result = server.normalize("agy-bin", {"groups": [
            {"name": "Gemini Models", "buckets": [
                {"id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.75, "reset_time": "2026-11-23T17:32:12Z"},
                {"id": "gemini-5h", "window": "5h", "remaining_fraction": 1}]},
            {"name": "Claude and GPT models", "buckets": [
                {"id": "3p-5h", "window": "5h", "remaining_fraction": 0.1},
                {"id": "3p-weekly", "window": "weekly", "remaining_fraction": None}]},
            {"name": "Gemini 4 Argon", "buckets": [
                {"id": "gemini-argon-wtu-weekly", "window": "weekly", "remaining_fraction": 0},
                {"id": "off", "window": "weekly", "remaining_fraction": 1, "disabled": True}]}]})
        self.assertEqual(result["name"], "Gemini")
        self.assertEqual([(w.get("group"), w["label"], w["used"], w["duration_minutes"]) for w in result["windows"]], [
            (None, "5-hour", 0, 300), (None, "Weekly", 25, 10080), ("Claude & GPT", "5-hour", 90, 300),
            ("Gemini 4 Argon", "Weekly", 100, 10080)])
        self.assertEqual(result["windows"][1]["resets_at"], "2026-11-23T17:32:12Z")
        with self.assertRaises(ValueError):
            server.normalize("agy-bin", {"groups": []})

    def test_unknown_not_zero(self):
        with self.assertRaises(ValueError):
            server.normalize("claude-bin", {"rate_limits_available": False})
        self.assertIsNone(server.percent(None))
        self.assertIsNone(server.percent(float("nan")))
        self.assertEqual(server.percent(120), 100)

    def test_cache_and_failure(self):
        old = {"id": "chatgpt", "updated_at": 1, "attempted_at": 1, "windows": [{"used": 50}]}
        with patch.dict(server.CACHE, {"chatgpt": old}, clear=True), patch.object(server.subprocess, "run", side_effect=RuntimeError("secret")) as run:
            result = server.load("chatgpt")
            self.assertEqual(result["windows"], old["windows"])
            self.assertEqual(result["updated_at"], 1)
            self.assertNotIn("secret", result["error"])
            self.assertEqual(server.load("chatgpt"), result)
            self.assertEqual(run.call_count, 1)


    def write_log(self, root, name, text, mtime):
        path = Path(root) / name
        path.write_text(text)
        os.utime(path, (mtime, mtime))

    def test_agy_auth_reads_last_verdict(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertIsNone(server.agy_auth(Path(root)))
            self.write_log(root, "cli-20261124_100000.log", "Print mode: silent auth succeeded\n", 100)
            self.write_log(root, "cli-20261124_110000.log", "no verdict here\n", 200)
            self.assertEqual(server.agy_auth(Path(root)), ("ok", 100))
            self.write_log(root, "cli-20261124_120000.log",
                           "silent auth failed\ntriggering interactive OAuth\n", 300)
            self.assertEqual(server.agy_auth(Path(root)), ("bad", 300))
            # Interactive sign-in finishing in the same run wins.
            self.write_log(root, "cli-20261124_130000.log",
                           "triggering interactive OAuth\nOAuth: authenticated successfully as x\n", 400)
            self.assertEqual(server.agy_auth(Path(root)), ("ok", 400))

    def test_agy_backoff_until_sign_in(self):
        now = [1_000_000.0]
        auth = [("bad", 0)]
        with patch.dict(server.CACHE, {}, clear=True), \
                patch.object(server.time, "time", lambda: now[0]), \
                patch.object(server, "agy_auth", lambda: auth[0]), \
                patch.object(server.subprocess, "run", side_effect=RuntimeError("oauth")) as run:
            first = server.load("agy-bin")
            self.assertEqual(run.call_count, 1)
            self.assertTrue(first["auth_needed"])
            self.assertEqual(first["retry_at"], now[0] + 900)
            # Polls inside the backoff don't run agy.
            now[0] += 600
            server.load("agy-bin")
            self.assertEqual(run.call_count, 1)
            now[0] += 400
            server.load("agy-bin")
            self.assertEqual(run.call_count, 2)
            self.assertEqual(server.CACHE["agy-bin"]["retry_at"], now[0] + 3600)
            # A sign-in after the failure clears the backoff at once.
            now[0] += 200
            auth[0] = ("ok", now[0] - 1)
            server.load("agy-bin")
            self.assertEqual(run.call_count, 3)

    def test_agy_fresh_start_respects_recent_failure(self):
        with patch.dict(server.CACHE, {}, clear=True), \
                patch.object(server.time, "time", lambda: 10_000.0), \
                patch.object(server, "agy_auth", lambda: ("bad", 9_000.0)), \
                patch.object(server.subprocess, "run") as run:
            entry = server.load("agy-bin")
            run.assert_not_called()
            self.assertTrue(entry["auth_needed"])


if __name__ == "__main__":
    unittest.main()
