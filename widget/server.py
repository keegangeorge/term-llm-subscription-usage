#!/usr/bin/env python3
"""Read-only, fixed-provider subscription bridge. No model calls or raw CLI output."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
import shutil
import subprocess
import threading
import time

TTL = 120
LOCK = threading.Lock()
CACHE = {}
BINARY = shutil.which("term-llm") or str(Path.home() / ".local/bin/term-llm")


def percent(value):
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        return None
    return max(0, min(100, value))


def window(label, value, key="used_percent", duration=None):
    value = value or {}
    used = percent(value.get(key))
    if used is None:
        return None
    return {"label": label, "used": used, "resets_at": value.get("resets_at"),
            "duration_minutes": duration or value.get("duration_minutes")}


PROVIDERS = ("chatgpt", "claude-bin", "agy-bin")
NAMES = {"chatgpt": "Codex", "claude-bin": "Claude", "agy-bin": "Gemini"}
AGY_WINDOWS = {"5h": ("5-hour", 300), "weekly": ("Weekly", 10080)}


def agy_windows(data):
    # agy reports fraction remaining per bucket; convert to percent used. The
    # "Gemini Models" group is the main pool (unprefixed, so it gets rings);
    # other groups (Claude/GPT via Google, Argon) are separate allowances.
    windows = []
    for group in data.get("groups") or []:
        name = str(group.get("name") or "")
        ids = [str(b.get("id") or "") for b in group.get("buckets") or []]
        main = name == "Gemini Models" or bool({"gemini-5h", "gemini-weekly"} & set(ids))
        prefix = "" if main else "Claude & GPT" if any(i.startswith("3p-") for i in ids) else name.removesuffix(" Models")
        # 5-hour before weekly, matching the Claude card.
        buckets = sorted(group.get("buckets") or [], key=lambda b: b.get("window") != "5h")
        for bucket in buckets:
            if bucket.get("disabled"):
                continue
            remaining = percent(bucket.get("remaining_fraction"))
            if remaining is None or remaining > 1:
                continue
            label, duration = AGY_WINDOWS.get(bucket.get("window"), (str(bucket.get("window") or "Limit"), None))
            item = window(label, {"used": round((1 - remaining) * 100, 1), "resets_at": bucket.get("reset_time")},
                          "used", duration)
            if item:
                # The UI shows a subheading per group; ungrouped windows get rings.
                if prefix:
                    item["group"] = prefix
                windows.append(item)
    return windows


def normalize(provider, data):
    windows = []
    if provider == "agy-bin":
        windows = agy_windows(data)
        plan = data.get("plan")
    elif provider == "chatgpt":
        for limit in data.get("limits") or []:
            name = limit.get("name", "Codex")
            for key in ("primary_window", "secondary_window"):
                raw = limit.get(key) or {}
                duration = raw.get("duration_minutes")
                label = "Weekly" if duration == 10080 else "5-hour" if duration == 300 else name
                if name.lower() != "codex":
                    label = name + " · " + label if label != name else name
                item = window(label, raw)
                if item:
                    item["limit_reached"] = bool(limit.get("limit_reached"))
                    windows.append(item)
        plan = data.get("plan")
    else:
        limits = data.get("rate_limits") or {}
        for key, label, duration in (("five_hour", "5-hour", 300), ("seven_day", "Weekly", 10080)):
            item = window(label, limits.get(key), "utilization", duration)
            if item:
                windows.append(item)
        # Model-specific allowances are separate from the all-model weekly pool.
        for raw in limits.get("model_scoped") or []:
            item = window(str(raw.get("display_name") or "Model"), raw, "utilization", 10080)
            if item:
                windows.append(item)
        plan = data.get("subscription_type")
    if not windows:
        raise ValueError("No subscription limits available")
    return {"id": provider, "name": NAMES[provider], "plan": plan, "windows": windows}


AGY_LOGS = Path.home() / ".gemini" / "antigravity-cli" / "log"
AGY_AUTH_OK = ("silent auth succeeded", "OAuth: authenticated successfully")
AGY_AUTH_BAD = ("silent auth failed", "triggering interactive OAuth")
# When agy can't sign in silently it opens a browser OAuth page, even from
# print mode. So after a Gemini failure, wait longer before each retry
# (15 min, 1 h, then 6 h) instead of opening a tab every poll.
AGY_BACKOFF = (900, 3600, 21600)


def agy_auth(log_dir=AGY_LOGS, scan=30):
    """("ok" | "bad", when) from agy's own CLI logs: the last sign-in verdict
    in the newest log that has one. Reads logs only, never credentials, and
    never starts agy. None if there's no verdict to go on."""
    try:
        logs = sorted(log_dir.glob("cli-*.log"), reverse=True)[:scan]
    except OSError:
        return None
    for path in logs:
        try:
            text = path.read_text(errors="replace")
        except OSError:
            continue
        verdict, at = None, -1
        for state, markers in (("ok", AGY_AUTH_OK), ("bad", AGY_AUTH_BAD)):
            for marker in markers:
                pos = text.rfind(marker)
                if pos > at:
                    verdict, at = state, pos
        if verdict:
            try:
                return verdict, path.stat().st_mtime
            except OSError:
                return verdict, 0
    return None


def agy_blocked(previous, now):
    """Whether to skip running agy this poll."""
    auth = agy_auth()
    failed_at = previous.get("failed_at", 0)
    # A sign-in since the last failure (e.g. `agy` run in a terminal) clears
    # the backoff straight away.
    if auth and auth[0] == "ok" and auth[1] > failed_at:
        return False
    if now < previous.get("retry_at", 0):
        return True
    # Freshly started, but agy's log already shows a recent failed sign-in:
    # don't open another tab to find that out.
    return bool(not failed_at and auth and auth[0] == "bad" and now - auth[1] < AGY_BACKOFF[-1])


def load(provider):
    now = time.time()
    previous = CACHE.get(provider, {})
    if now - previous.get("attempted_at", 0) < TTL:
        return previous
    if provider == "agy-bin" and agy_blocked(previous, now):
        auth = agy_auth()
        needed = bool(auth and auth[0] == "bad")
        entry = {**previous, "id": provider, "name": NAMES[provider], "attempted_at": now,
                 "auth_needed": needed,
                 "error": "Gemini sign-in needed: run agy in a terminal" if needed
                 else previous.get("error") or "Could not refresh subscription limits"}
        if not entry.get("failed_at"):
            entry.update(failed_at=now, failures=1, retry_at=now + AGY_BACKOFF[0])
        CACHE[provider] = entry
        return entry
    try:
        result = subprocess.run([BINARY, "usage", "-p", provider, "--json"],
                                capture_output=True, text=True, timeout=40, check=True)
        entry = normalize(provider, json.loads(result.stdout))
        entry.update(updated_at=now, attempted_at=now, error=None)
    except Exception:
        # Retain last known usage; do not expose auth errors, paths or raw output.
        entry = {**previous, "id": provider, "name": NAMES[provider],
                 "attempted_at": now, "error": "Could not refresh subscription limits"}
        if provider == "agy-bin":
            failures = previous.get("failures", 0)
            entry.update(failures=failures + 1, failed_at=now,
                         retry_at=now + AGY_BACKOFF[min(failures, len(AGY_BACKOFF) - 1)])
            auth = agy_auth()
            if auth and auth[0] == "bad":
                entry["error"] = "Gemini sign-in needed: run agy in a terminal"
                entry["auth_needed"] = True
    CACHE[provider] = entry
    return entry


def snapshot():
    # Serialize snapshots and coalesce concurrent tabs. Fetch providers in parallel.
    with LOCK:
        with ThreadPoolExecutor(max_workers=len(PROVIDERS)) as executor:
            providers = list(executor.map(load, PROVIDERS))
        return {"providers": providers, "refresh_seconds": TTL,
                "fetched_at": datetime.now(timezone.utc).isoformat()}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0].rstrip("/")
        if path.endswith("/health") or path == "":
            data = {"ok": True}
        elif path.endswith("/usage"):
            data = snapshot()
        else:
            self.send_error(404)
            return
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
