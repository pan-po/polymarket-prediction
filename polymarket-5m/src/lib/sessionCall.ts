// Session-start call: a logistic model trained on months of 5-minute sessions
// (see research/research.py). Features must match the Python definitions exactly.
import type { Candle } from "./types";

export interface SessionModel {
  features: string[];
  mean: number[];
  scale: number[];
  coef: number[];
  intercept: number;
  trained_sessions: number;
  train_until: number;
  test_accuracy: number;
}

export type SessionFeatures = Record<string, number>;

const avgOf = (c: Candle) => (c.open + c.high + c.low + c.close) / 4;

function sampleStd(xs: number[]): number {
  const n = xs.length;
  if (n < 2) return NaN;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const v = xs.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1);
  return Math.sqrt(v);
}

function emaLast(xs: number[], span: number): number {
  // pandas ewm(span, adjust=True) over the full history; over 400+ points this
  // matches the recursive form to well under 1e-6 relative.
  const alpha = 2 / (span + 1);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = Math.pow(1 - alpha, xs.length - 1 - i);
    num += w * xs[i];
    den += w;
  }
  return num / den;
}

/**
 * Features at session start t0 (unix s, multiple of 300). `candles` must be
 * ascending 1-minute candles that include the candle at time t0-60 and at
 * least 700 minutes before it. Returns null when history is insufficient.
 */
/** True when the candle that closes at `t0` is present; without it the features would be forward-filled from stale data. */
export const hasLastCandle = (candles: Candle[], t0: number) => candles.some((c) => c.time === t0 - 60);

export function sessionFeatures(candles: Candle[], t0: number): SessionFeatures | null {
  const byTime = new Map<number, Candle>();
  for (const c of candles) byTime.set(c.time, c);
  const need = 700;
  const series: Candle[] = [];
  for (let t = t0 - 60 - (need - 1) * 60; t <= t0 - 60; t += 60) {
    const c = byTime.get(t) ?? series[series.length - 1];
    if (!c) return null;
    series.push(c.time === t ? c : { ...c, time: t, open: c.close, high: c.close, low: c.close }); // forward-fill gaps
  }
  const n = series.length;
  const last = series[n - 1];
  const close = series.map((c) => c.close);
  const lr: number[] = [];
  for (let i = 1; i < n; i++) lr.push(Math.log(close[i] / close[i - 1]));
  const f: SessionFeatures = {};
  for (const k of [1, 3, 5, 15, 30, 60]) f[`r${k}`] = Math.log(close[n - 1] / close[n - 1 - k]);
  f.vol15 = sampleStd(lr.slice(-15));
  f.vol60 = sampleStd(lr.slice(-60));
  f.vol_ratio = f.vol15 / f.vol60;
  const sig = f.vol60;
  const rng = last.high - last.low;
  f.upper_wick = (last.high - Math.max(last.open, last.close)) / rng;
  f.lower_wick = (Math.min(last.open, last.close) - last.low) / rng;
  f.body = (last.close - last.open) / rng;
  const l3 = series.slice(-3);
  const r3h = Math.max(...l3.map((c) => c.high));
  const r3l = Math.min(...l3.map((c) => c.low));
  f.upper_wick3 = (r3h - Math.max(l3[0].open, last.close)) / (r3h - r3l);
  f.lower_wick3 = (Math.min(l3[0].open, last.close) - r3l) / (r3h - r3l);
  const l30 = series.slice(-30);
  const h30 = Math.max(...l30.map((c) => c.high));
  const lo30 = Math.min(...l30.map((c) => c.low));
  f.range_pos30 = (last.close - lo30) / (h30 - lo30);
  const vwap = (k: number) => {
    const s = series.slice(-k);
    let pv = 0;
    let v = 0;
    for (const c of s) {
      pv += avgOf(c) * c.volume;
      v += c.volume;
    }
    return pv / v;
  };
  f.vwap30_gap = Math.log(last.close / vwap(30)) / sig;
  f.vwap60_gap = Math.log(last.close / vwap(60)) / sig;
  const e9 = emaLast(close, 9);
  const e21 = emaLast(close, 21);
  f.ema9_gap = Math.log(last.close / e9) / sig;
  f.ema21_gap = Math.log(last.close / e21) / sig;
  f.ema_cross = Math.log(e9 / e21) / sig;
  // RSI 14 with simple moving averages, as in the research script
  let up = 0;
  let dn = 0;
  for (let i = n - 14; i < n; i++) {
    const d = close[i] - close[i - 1];
    if (d > 0) up += d;
    else dn -= d;
  }
  const rsi = dn === 0 ? 100 : 100 - 100 / (1 + up / 14 / (dn / 14));
  f.rsi14 = rsi / 100 - 0.5;
  const meanVol = (k: number) => series.slice(-k).reduce((a, c) => a + c.volume, 0) / k;
  f.vol_spike = meanVol(5) / meanVol(60);
  f.twap_gap = Math.log(last.close / avgOf(last)) / sig;
  const tFeat = t0 - 60;
  const hour = (tFeat % 86400) / 3600;
  f.hod_sin = Math.sin((2 * Math.PI * hour) / 24);
  f.hod_cos = Math.cos((2 * Math.PI * hour) / 24);
  const dow = (Math.floor(tFeat / 86400) + 4) % 7;
  f.weekend = dow >= 5 ? 1 : 0;
  // previous sessions: session starting at S has open ref avg[S-60], close ref avg[S+240]
  const avgAt = (t: number) => avgOf(series[n - 1 - (t0 - 60 - t) / 60]);
  const outcome = (k: number) => {
    const S = t0 - 300 * k;
    return avgAt(S + 240) >= avgAt(S - 60) ? 1 : 0;
  };
  const outs: number[] = [];
  for (let k = 1; k <= 12; k++) outs.push(outcome(k));
  for (let k = 1; k <= 6; k++) f[`s${k}`] = outs[k - 1] * 2 - 1;
  f.ups6 = outs.slice(0, 6).reduce((a, b) => a + b * 2 - 1, 0) / 6;
  f.ups12 = (outs.reduce((a, b) => a + b, 0) / 12) * 2 - 1;
  // signed streak of identical outcomes ending with the most recent one
  let streak = outs[0] === 1 ? 1 : -1;
  for (let k = 1; k < outs.length && outs[k] === outs[0]; k++) streak += outs[0] === 1 ? 1 : -1;
  f.streak = streak;
  f.sess_r1 = Math.log(avgAt(t0 - 60) / avgAt(t0 - 360));
  f.sess_r2 = Math.log(avgAt(t0 - 360) / avgAt(t0 - 660));
  for (const k of Object.keys(f)) if (!Number.isFinite(f[k])) return null;
  return f;
}

export interface SessionCall {
  pUp: number;
  /** standardized feature contributions, largest first */
  drivers: { feature: string; contribution: number; value: number }[];
}

export function sessionCall(f: SessionFeatures, m: SessionModel): SessionCall {
  let z = m.intercept;
  const drivers: SessionCall["drivers"] = [];
  m.features.forEach((name, i) => {
    const x = (f[name] - m.mean[i]) / (m.scale[i] || 1);
    const c = m.coef[i] * x;
    z += c;
    drivers.push({ feature: name, contribution: c, value: f[name] });
  });
  drivers.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  return { pUp: 1 / (1 + Math.exp(-z)), drivers };
}
