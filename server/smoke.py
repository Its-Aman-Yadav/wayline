"""Explicit network smoke test for the deployed or local API, using public city centres."""
import json
import sys
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen
from urllib.error import HTTPError

root = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://127.0.0.1:8787"


def request(path, data=None):
    payload = json.dumps(data).encode() if data else None
    try:
        with urlopen(Request(root+path, data=payload, headers={"Content-Type": "application/json"}),
                     timeout=100) as res:
            return json.load(res)
    except HTTPError as error:
        raise SystemExit(f"HTTP {error.code} — {error.read(500).decode(errors='replace')}") from error


if __name__ == "__main__":
    assert request("/health/")["status"] == "ok"
    assert request("/api/places/?q=Chicago")
    roads = request("/api/plan/", {"origin": [-87.63, 41.88], "destination": [-83.05,42.33],
                    "departure": (datetime.now(timezone.utc)+timedelta(hours=2)).isoformat(),
                    "load": 28000, "spacing": 25})
    for road in roads:
        assert road["stops"][1]["mile"] == 25
        assert all(len(s["hours"]) == 49 for s in road["stops"])
        print(len(road["stops"]), "checkpoints,", round(road["stops"][-1]["mile"]), "mi")
    if len(roads) != 3:
        sys.exit(f"Provider returned only {len(roads)} distinct alternatives.")
    print("Three routes and all forecast frames returned.")
