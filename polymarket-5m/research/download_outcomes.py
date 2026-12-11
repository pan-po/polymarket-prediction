"""Download official outcomes of closed Polymarket 5-minute BTC markets into data/outcomes.csv.

Gamma caps `offset` at 2000, so this pages by start-date windows instead (4 hours = 48 markets per page).

Usage: python download_outcomes.py [days]
Columns: start, slug, result (Up/Down), up_token, down_token, fees_enabled, taker_base_fee
"""
import csv
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 21
OUT = Path(__file__).parent / "data" / "outcomes.csv"
BASE = "https://gamma-api.polymarket.com/events?"
WINDOW = timedelta(hours=4)


def get(params):
    url = BASE + urllib.parse.urlencode(params)
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            print(f"retry {attempt + 1}: {e}", flush=True)
            time.sleep(4 * (attempt + 1))
    print("giving up on window " + url, flush=True)
    return []


def parse(ev):
    slug = ev.get("slug", "")
    if not slug.startswith("btc-updown-5m-"):
        return None
    m = ev["markets"][0]
    try:
        outs = json.loads(m.get("outcomes") or "[]")
        prices = json.loads(m.get("outcomePrices") or "[]")
        ids = json.loads(m.get("clobTokenIds") or "[]")
    except json.JSONDecodeError:
        return None
    if "Up" not in outs or len(prices) != 2:
        return None
    ui = outs.index("Up")
    if float(prices[ui]) == 1:
        result = "Up"
    elif float(prices[ui]) == 0:
        result = "Down"
    else:
        return None
    start = int(slug.rsplit("-", 1)[1])
    return (start, slug, result, ids[ui] if ids else "", ids[1 - ui] if len(ids) > 1 else "",
            int(bool(m.get("feesEnabled"))), m.get("takerBaseFee") or 0)


def main():
    rows = {}
    now = datetime.now(timezone.utc)
    cursor = now - timedelta(days=DAYS)
    n = 0
    while cursor < now:
        wend = cursor + WINDOW
        events = get({
            "series_slug": "btc-up-or-down-5m", "closed": "true", "limit": 50,
            "start_date_min": cursor.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "start_date_max": wend.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "order": "startTime", "ascending": "true",
        })
        for ev in events:
            r = parse(ev)
            if r:
                rows[r[0]] = r
        cursor = wend
        n += 1
        if n % 12 == 0:
            print(f"{n} windows, {len(rows)} resolved markets, up to {cursor.isoformat()}", flush=True)
        time.sleep(0.4)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["start", "slug", "result", "up_token", "down_token", "fees_enabled", "taker_base_fee"])
        for s in sorted(rows):
            w.writerow(rows[s])
    print(f"wrote {len(rows)} outcomes to {OUT}")


if __name__ == "__main__":
    main()
