"""Which features, known at the session start, predict the Polymarket 5-minute BTC outcome?

Reads data/candles_1m.csv and data/outcomes.csv, builds one row per 5-minute session with
features computed only from candles that are complete at the session start, then evaluates
logistic regression and LightGBM on a strict time split against naive baselines.

Usage: python research.py [--export ../src/lib/sessionModel.json]
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler

try:
    import lightgbm as lgb
except ImportError:  # pragma: no cover
    lgb = None

DATA = Path(__file__).parent / "data"


def load():
    c = pd.read_csv(DATA / "candles_1m.csv").sort_values("time").drop_duplicates("time")
    c = c.set_index("time")
    # reindex to a full minute grid so lookbacks are exact; forward-fill tiny gaps
    full = np.arange(c.index.min(), c.index.max() + 60, 60)
    c = c.reindex(full)
    c["gap"] = c["close"].isna()
    c[["open", "high", "low", "close"]] = c[["open", "high", "low", "close"]].ffill()
    c["volume"] = c["volume"].fillna(0)
    o = pd.read_csv(DATA / "outcomes.csv") if (DATA / "outcomes.csv").exists() else pd.DataFrame(columns=["start", "result"])
    return c, o


def rsi(close: pd.Series, n=14):
    d = close.diff()
    up = d.clip(lower=0).rolling(n).mean()
    dn = (-d.clip(upper=0)).rolling(n).mean()
    rs = up / dn.replace(0, np.nan)
    return 100 - 100 / (1 + rs)


def build(c: pd.DataFrame, o: pd.DataFrame) -> pd.DataFrame:
    close, high, low, open_, vol = c["close"], c["high"], c["low"], c["open"], c["volume"]
    avg = (open_ + high + low + close) / 4  # candle TWAP proxy
    lr = np.log(close).diff()
    f = pd.DataFrame(index=c.index)
    # --- returns over k minutes
    for k in (1, 3, 5, 15, 30, 60):
        f[f"r{k}"] = np.log(close / close.shift(k))
    # --- volatility
    f["vol15"] = lr.rolling(15).std()
    f["vol60"] = lr.rolling(60).std()
    f["vol_ratio"] = f["vol15"] / f["vol60"]
    sig = f["vol60"].replace(0, np.nan)
    # --- wicks of the last candle and last 3 candles
    rng = (high - low).replace(0, np.nan)
    f["upper_wick"] = (high - np.maximum(open_, close)) / rng
    f["lower_wick"] = (np.minimum(open_, close) - low) / rng
    f["body"] = (close - open_) / rng
    r3h = high.rolling(3).max()
    r3l = low.rolling(3).min()
    r3 = (r3h - r3l).replace(0, np.nan)
    f["upper_wick3"] = (r3h - np.maximum(open_.shift(2), close)) / r3
    f["lower_wick3"] = (np.minimum(open_.shift(2), close) - r3l) / r3
    # --- position in recent range
    h30, l30 = high.rolling(30).max(), low.rolling(30).min()
    f["range_pos30"] = (close - l30) / (h30 - l30).replace(0, np.nan)
    # --- distance from VWAP / EMAs in sigma units
    pv = (avg * vol).rolling(30).sum() / vol.rolling(30).sum().replace(0, np.nan)
    f["vwap30_gap"] = np.log(close / pv) / sig
    pv60 = (avg * vol).rolling(60).sum() / vol.rolling(60).sum().replace(0, np.nan)
    f["vwap60_gap"] = np.log(close / pv60) / sig
    f["ema9_gap"] = np.log(close / close.ewm(span=9).mean()) / sig
    f["ema21_gap"] = np.log(close / close.ewm(span=21).mean()) / sig
    f["ema_cross"] = np.log(close.ewm(span=9).mean() / close.ewm(span=21).mean()) / sig
    f["rsi14"] = rsi(close) / 100 - 0.5
    f["vol_spike"] = vol.rolling(5).mean() / vol.rolling(60).mean().replace(0, np.nan)
    # --- structural: last price vs the open-reference TWAP proxy of this same minute
    f["twap_gap"] = np.log(close / avg) / sig
    # --- time of day
    hour = (f.index % 86400) / 3600
    f["hod_sin"] = np.sin(2 * np.pi * hour / 24)
    f["hod_cos"] = np.cos(2 * np.pi * hour / 24)
    f["dow"] = ((f.index // 86400) + 4) % 7  # 0 = Monday
    f["weekend"] = (f["dow"] >= 5).astype(float)

    # --- sessions: start t0 is a multiple of 300; features come from the candle [t0-60, t0)
    starts = np.array([t for t in c.index if t % 300 == 0])
    rows = f.reindex(starts - 60)
    rows.index = starts
    open_ref = avg.reindex(starts - 60).values
    close_ref = avg.reindex(starts + 240).values
    rows["open_ref"] = open_ref
    rows["close_ref"] = close_ref
    rows["proxy_up"] = (close_ref >= open_ref).astype(float)
    rows.loc[np.isnan(close_ref) | np.isnan(open_ref), "proxy_up"] = np.nan
    gap_any = c["gap"].rolling(70).max().reindex(starts - 60).values
    rows["bad"] = (gap_any > 0)

    # --- previous session outcomes (proxy, so they are computable live), shifted so they are known at t0
    prev = rows["proxy_up"].shift(1)  # outcome of the session that ended at t0
    for k in range(1, 7):
        rows[f"s{k}"] = rows["proxy_up"].shift(k) * 2 - 1
    rows["ups6"] = sum(rows[f"s{k}"] for k in range(1, 7)) / 6
    rows["ups12"] = (rows["proxy_up"].shift(1).rolling(12).mean() * 2 - 1)
    # signed streak length of identical outcomes ending at t0
    streak = np.zeros(len(rows))
    pv = prev.values
    for i in range(1, len(rows)):
        if np.isnan(pv[i]):
            streak[i] = 0
        elif pv[i] == pv[i - 1]:
            streak[i] = streak[i - 1] + (1 if pv[i] == 1 else -1)
        else:
            streak[i] = 1 if pv[i] == 1 else -1
    rows["streak"] = streak
    # last two session returns (close_ref to close_ref)
    rows["sess_r1"] = np.log(rows["open_ref"] / rows["open_ref"].shift(1))
    rows["sess_r2"] = np.log(rows["open_ref"].shift(1) / rows["open_ref"].shift(2))

    # --- official labels where available
    if len(o):
        off = o.set_index("start")["result"].map({"Up": 1.0, "Down": 0.0})
        rows["official_up"] = off.reindex(rows.index)
    else:
        rows["official_up"] = np.nan
    rows["y"] = rows["official_up"].where(rows["official_up"].notna(), rows["proxy_up"])
    rows["label_source"] = np.where(rows["official_up"].notna(), "official", "proxy")
    return rows


FEATURES = [
    "r1", "r3", "r5", "r15", "r30", "r60",
    "vol15", "vol60", "vol_ratio",
    "upper_wick", "lower_wick", "body", "upper_wick3", "lower_wick3",
    "range_pos30", "vwap30_gap", "vwap60_gap", "ema9_gap", "ema21_gap", "ema_cross", "rsi14", "vol_spike",
    "twap_gap",
    "hod_sin", "hod_cos", "weekend",
    "s1", "s2", "s3", "s4", "s5", "s6", "ups6", "ups12", "streak", "sess_r1", "sess_r2",
]


def evaluate(name, y, p):
    pred = (p >= 0.5).astype(int)
    acc = (pred == y).mean()
    conf = np.abs(p - 0.5)
    out = {
        "model": name,
        "n": int(len(y)),
        "accuracy": round(float(acc), 4),
        "auc": round(float(roc_auc_score(y, p)), 4) if len(np.unique(y)) > 1 else None,
        "brier": round(float(brier_score_loss(y, p)), 4),
        "logloss": round(float(log_loss(y, np.clip(p, 1e-6, 1 - 1e-6))), 4),
    }
    for q in (0.5, 0.8, 0.9):
        thr = np.quantile(conf, q)
        m = conf >= thr
        out[f"acc_top{int((1 - q) * 100)}pct"] = round(float((pred[m] == y[m]).mean()), 4)
        out[f"n_top{int((1 - q) * 100)}pct"] = int(m.sum())
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", default=None, help="write logistic model weights as JSON for the app")
    ap.add_argument("--test-frac", type=float, default=0.3)
    args = ap.parse_args()

    c, o = load()
    rows = build(c, o)
    data = rows.dropna(subset=FEATURES + ["y"])
    data = data[~data["bad"]]
    print(f"sessions: {len(rows)} total, {len(data)} usable; official labels: {(data['label_source'] == 'official').sum()}")
    both = data.dropna(subset=["official_up"])
    if len(both):
        agree = (both["official_up"] == both["proxy_up"]).mean()
        print(f"proxy label agrees with official outcome on {agree:.1%} of {len(both)} sessions")
    print(f"base rate Up: {data['y'].mean():.3f}")

    n_test = int(len(data) * args.test_frac)
    train, test = data.iloc[:-n_test], data.iloc[-n_test:]
    print(f"train {len(train)} sessions ({pd.to_datetime(train.index[0], unit='s')} .. {pd.to_datetime(train.index[-1], unit='s')})")
    print(f"test  {len(test)} sessions ({pd.to_datetime(test.index[0], unit='s')} .. {pd.to_datetime(test.index[-1], unit='s')})")
    ytr, yte = train["y"].values.astype(int), test["y"].values.astype(int)

    results = []
    # --- baselines
    results.append(evaluate("always Up", yte, np.full(len(yte), 0.5001)))
    results.append(evaluate("follow last session", yte, np.where(test["s1"].values > 0, 0.6, 0.4)))
    results.append(evaluate("fade last session", yte, np.where(test["s1"].values > 0, 0.4, 0.6)))
    results.append(evaluate("follow last 5-min return", yte, np.where(test["r5"].values > 0, 0.6, 0.4)))
    results.append(evaluate("fade last 5-min return", yte, np.where(test["r5"].values > 0, 0.4, 0.6)))
    results.append(evaluate("twap gap sign", yte, np.where(test["twap_gap"].values > 0, 0.6, 0.4)))

    # --- logistic regression
    scaler = StandardScaler().fit(train[FEATURES].values)
    Xtr, Xte = scaler.transform(train[FEATURES].values), scaler.transform(test[FEATURES].values)
    lr_model = LogisticRegression(C=0.05, max_iter=2000).fit(Xtr, ytr)
    p_lr = lr_model.predict_proba(Xte)[:, 1]
    results.append(evaluate("logistic (all features)", yte, p_lr))

    # --- LightGBM
    p_gb = None
    if lgb is not None:
        gbm = lgb.LGBMClassifier(
            n_estimators=400, learning_rate=0.02, num_leaves=15, min_child_samples=200,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=5.0, verbose=-1,
        ).fit(train[FEATURES].values, ytr)
        p_gb = gbm.predict_proba(test[FEATURES].values)[:, 1]
        results.append(evaluate("lightgbm (all features)", yte, p_gb))

    print("\n=== out-of-sample results (test period) ===")
    print(pd.DataFrame(results).to_string(index=False))

    # --- single-feature screens: which raw ideas carry any signal?
    print("\n=== single-feature logistic fits, test accuracy / AUC ===")
    screen = []
    for feat in FEATURES:
        sc = StandardScaler().fit(train[[feat]].values)
        m = LogisticRegression(C=1.0).fit(sc.transform(train[[feat]].values), ytr)
        p = m.predict_proba(sc.transform(test[[feat]].values))[:, 1]
        screen.append((feat, round(float(((p >= 0.5) == yte).mean()), 4), round(float(roc_auc_score(yte, p)), 4), round(float(m.coef_[0][0]), 4)))
    screen.sort(key=lambda x: -abs(x[2] - 0.5))
    print(pd.DataFrame(screen, columns=["feature", "acc", "auc", "coef"]).to_string(index=False))

    print("\n=== logistic coefficients (standardized) ===")
    coefs = sorted(zip(FEATURES, lr_model.coef_[0]), key=lambda x: -abs(x[1]))
    for f_, w in coefs[:15]:
        print(f"{f_:>14s} {w:+.4f}")

    # --- calibration of the logistic model
    print("\n=== calibration (logistic, test) ===")
    bins = pd.cut(p_lr, [0, 0.4, 0.45, 0.5, 0.55, 0.6, 1.0])
    cal = pd.DataFrame({"bin": bins, "y": yte, "p": p_lr}).groupby("bin", observed=True).agg(n=("y", "size"), actual_up=("y", "mean"), predicted=("p", "mean"))
    print(cal.to_string())

    if args.export:
        export = {
            "features": FEATURES,
            "mean": scaler.mean_.tolist(),
            "scale": scaler.scale_.tolist(),
            "coef": lr_model.coef_[0].tolist(),
            "intercept": float(lr_model.intercept_[0]),
            "trained_sessions": int(len(train)),
            "train_until": int(train.index[-1]),
            "test_accuracy": results[-2 if p_gb is not None else -1]["accuracy"],
            "test_auc": results[-2 if p_gb is not None else -1]["auc"],
            "fixtures": [
                {"t0": int(t0), "features": {k: float(test.loc[t0, k]) for k in FEATURES}, "pUp": float(p_lr[i])}
                for i, t0 in enumerate(test.index[-5:], start=len(test) - 5)
            ],
        }
        Path(args.export).write_text(json.dumps(export, indent=1))
        print(f"\nexported logistic model to {args.export}")


if __name__ == "__main__":
    sys.exit(main())
