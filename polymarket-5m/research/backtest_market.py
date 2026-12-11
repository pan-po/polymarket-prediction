"""Does the session-start model beat Polymarket's own price at the start of the session?

For recent resolved markets (data/outcomes.csv) this fetches the Up token's 60-second price
buckets, takes the market price during the first minute of the session, and compares it with the
exported logistic model (src/lib/sessionModel.json) on official outcomes.

Usage: python backtest_market.py [max_sessions]
Writes data/market_backtest.csv and prints accuracy and a simple trading simulation.
"""
import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from research import FEATURES, build, load  # noqa: E402

DATA = Path(__file__).parent / "data"
MODEL = Path(__file__).parent.parent / "src" / "lib" / "sessionModel.json"
MAX = int(sys.argv[1]) if len(sys.argv) > 1 else 1500
HIST = "https://data-api.polymarket.com/v2/prices-history?tokenId={}&start={}&end={}&bucketSeconds=60"


def price_history(token, start):
    url = HIST.format(token, start - 60, start + 300)
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read()).get("data", [])
        except Exception as e:  # noqa: BLE001
            time.sleep(3 * (attempt + 1))
            last = e
    print(f"skip {start}: {last}", flush=True)
    return None


def main():
    m = json.loads(MODEL.read_text())
    c, o = load()
    rows = build(c, o)
    X = rows[FEATURES]
    z = m["intercept"] + ((X.values - np.array(m["mean"])) / np.array(m["scale"])) @ np.array(m["coef"])
    rows["p_model"] = 1 / (1 + np.exp(-z))
    official = o.set_index("start")
    starts = [s for s in sorted(official.index, reverse=True) if s in rows.index and s > m["train_until"]]
    starts = starts[:MAX]
    print(f"{len(starts)} resolved sessions after the training period, fetching market prices...", flush=True)

    out_path = DATA / "market_backtest.csv"
    cached = pd.read_csv(out_path).set_index("start") if out_path.exists() else pd.DataFrame()
    recs = []
    for i, s in enumerate(starts):
        if len(cached) and s in cached.index:
            recs.append(cached.loc[s].to_dict() | {"start": s})
            continue
        hist = price_history(official.loc[s, "up_token"], s)
        if hist is None:
            continue
        by_t = {h["timestamp"]: h["price"] for h in hist}
        p0 = by_t.get(s)            # market Up price during the first minute of the session
        p_pre = by_t.get(s - 60)    # price in the minute before the start
        p_last = by_t.get(s + 240)  # price during the final minute
        if p0 is None:
            continue
        recs.append({
            "start": s, "y": 1.0 if official.loc[s, "result"] == "Up" else 0.0,
            "fees": int(official.loc[s, "fees_enabled"]), "mkt0": p0, "mkt_pre": p_pre, "mkt_last": p_last,
            "p_model": float(rows.loc[s, "p_model"]), "proxy_up": float(rows.loc[s, "proxy_up"]),
        })
        if (i + 1) % 100 == 0:
            print(f"{i + 1}/{len(starts)}", flush=True)
            pd.DataFrame(recs).to_csv(out_path, index=False)
        time.sleep(0.25)
    df = pd.DataFrame(recs).dropna(subset=["mkt0", "p_model", "y"])
    df.to_csv(out_path, index=False)

    y = df["y"].values
    print(f"\n=== {len(df)} sessions with official outcome and market price at start ===")
    print(f"proxy label agrees with official: {(df['proxy_up'] == df['y']).mean():.1%}")
    print(f"base rate Up: {y.mean():.3f}")
    print(f"market at start (price>0.5 => Up) accuracy: {((df['mkt0'] > 0.5) == (y == 1)).mean():.3f}   mean |price-0.5| = {np.abs(df['mkt0'] - 0.5).mean():.3f}")
    print(f"model at start  accuracy (official labels): {((df['p_model'] >= 0.5) == (y == 1)).mean():.3f}")
    conf = np.abs(df["p_model"] - 0.5)
    for q in (0.5, 0.8):
        mask = conf >= conf.quantile(q)
        print(f"  model top {int((1 - q) * 100)}% confident: accuracy {((df['p_model'][mask] >= 0.5) == (y[mask] == 1)).mean():.3f} on {mask.sum()} sessions")

    print("\n=== simulation: buy the side the model favours when it is cheaper than the model by >= threshold ===")
    print("(pays $1 if right; entry = market price + 1c slippage; taker fee 0.05 x p x (1-p) per share where fees are enabled)")
    for thr in (0.0, 0.03, 0.05, 0.08, 0.10):
        pnl = []
        for _, r in df.iterrows():
            up_edge = r["p_model"] - (r["mkt0"] + 0.01)
            dn_edge = (1 - r["p_model"]) - ((1 - r["mkt0"]) + 0.01)
            if max(up_edge, dn_edge) < thr:
                continue
            buy_up = up_edge >= dn_edge
            cost = (r["mkt0"] if buy_up else 1 - r["mkt0"]) + 0.01
            win = (r["y"] == 1) == buy_up
            fee = 0.05 * cost * (1 - cost) if r["fees"] else 0.0
            pnl.append((1.0 if win else 0.0) - cost - fee)
        if pnl:
            a = np.array(pnl)
            print(f"threshold {thr:.2f}: {len(a):5d} trades, avg {a.mean():+.4f} $/share, win rate {(a > 0).mean():.3f}, total {a.sum():+.1f}")
        else:
            print(f"threshold {thr:.2f}: no trades")


if __name__ == "__main__":
    main()
