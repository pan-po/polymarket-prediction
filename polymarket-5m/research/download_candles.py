"""Download 1-minute BTC-USD candles from Coinbase Exchange (public, no key) into data/candles_1m.csv.

Usage: python download_candles.py [days]
Columns: time (unix s), low, high, open, close, volume. Ascending, de-duplicated.
"""
import csv
import json
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 120
OUT = Path(__file__).parent / "data" / "candles_1m.csv"
URL = "https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start={}&end={}"


def fetch(start: datetime, end: datetime):
    url = URL.format(start.strftime("%Y-%m-%dT%H:%M:%SZ"), end.strftime("%Y-%m-%dT%H:%M:%SZ"))
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            wait = 2 * (attempt + 1)
            print(f"retry {attempt + 1} after error: {e} (sleep {wait}s)", flush=True)
            time.sleep(wait)
    raise RuntimeError("giving up on " + url)


def main():
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    begin = now - timedelta(days=DAYS)
    rows = {}
    cursor = begin
    step = timedelta(minutes=300)
    n = 0
    while cursor < now:
        chunk_end = min(cursor + step, now)
        for row in fetch(cursor, chunk_end):
            rows[int(row[0])] = row
        cursor = chunk_end
        n += 1
        if n % 25 == 0:
            print(f"{n} requests, {len(rows)} candles, up to {cursor.isoformat()}", flush=True)
        time.sleep(0.12)  # stay well under the public rate limit
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "low", "high", "open", "close", "volume"])
        for t in sorted(rows):
            w.writerow(rows[t])
    print(f"wrote {len(rows)} candles to {OUT}")


if __name__ == "__main__":
    main()
