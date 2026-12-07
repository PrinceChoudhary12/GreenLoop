"""Check container readiness without printing dependency probe details."""

import json
import os
from urllib.request import urlopen


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or "8000")
    with urlopen(f"http://127.0.0.1:{port}/ready", timeout=3) as response:
        raise SystemExit(json.load(response).get("status") != "healthy")
