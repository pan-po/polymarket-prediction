import { clamp, normCdf } from "./math";
import type { Book, Candle, OpenRef, Prediction, Tick } from "./types";

/**
 * Time-weighted average price of ticks inside [fromMs, toMs].
 * Returns null when fewer than 3 ticks or under half the window is covered.
 */
export function twap(ticks: Tick[], fromMs: number, toMs: number): number | null {
  let i = 0;
  while (i < ticks.length && ticks[i].t < fromMs) i++;
  const startIdx = Math.max(0, i - 1);
  let sum = 0;
  let wsum = 0;
  let n = 0;
  for (let k = startIdx; k < ticks.length; k++) {
    const a = ticks[k];
    if (a.t > toMs) break;
    const next = ticks[k + 1];
    const segStart = Math.max(a.t, fromMs);
    const segEnd = Math.min(next ? next.t : toMs, toMs);
    const w = segEnd - segStart;
    if (w <= 0) continue;
    sum += a.p * w;
    wsum += w;
    n++;
  }
  if (n < 3 || wsum < (toMs - fromMs) * 0.5) return null;
  return sum / wsum;
}

/** EWMA realized volatility of 1-minute log returns (lambda 0.94), floored. */
export function calcSigma(candles: Candle[]): number {
  const cs = candles.slice(-121);
  if (cs.length < 10) return 0.0005;
  const lam = 0.94;
  let v = 0;
  let w = 0;
  let wt = 1;
  for (let i = cs.length - 1; i > 0; i--) {
    const r = Math.log(cs[i].close / cs[i - 1].close);
    v += wt * r * r;
    w += wt;
    wt *= lam;
  }
  return Math.max(Math.sqrt(v / w), 0.00012);
}

/**
 * The "price to beat": Chainlink's 60-second TWAP at the session open.
 * Uses tick-level TWAP over the minute before the start when available,
 * otherwise the average of the previous 1-minute candle (flagged approx).
 */
export function openRef(candles: Candle[], ticks: Tick[], start: number): OpenRef | null {
  const ms = start * 1000;
  const v = twap(ticks, ms - 60_000, ms);
  if (v != null) return { v, approx: false };
  const c = candles.find((x) => x.time === start - 60);
  if (c) return { v: (c.open + c.high + c.low + c.close) / 4, approx: true };
  const c2 = candles.find((x) => x.time === start);
  if (c2) return { v: c2.open, approx: true };
  return null;
}

export interface PredictInput {
  candles: Candle[];
  ticks: Tick[];
  lastPx: number | null;
  sigmaMin: number;
  start: number;
  end: number;
  nowMs: number;
}

/**
 * P(close TWAP >= open TWAP) under driftless Brownian motion with the
 * realized per-second volatility. The close reference is a 60-second TWAP, so
 * the effective variance is reduced accordingly.
 */
export function predict(input: PredictInput): Prediction | null {
  const { candles, ticks, lastPx, sigmaMin, start, end, nowMs } = input;
  const o = openRef(candles, ticks, start);
  if (!o || lastPx == null) return null;
  const R = (end * 1000 - nowMs) / 1000;
  const p = lastPx;
  let mean: number;
  let eff: number;
  if (R > 60) {
    mean = p;
    eff = R - 40;
  } else {
    const obs = twap(ticks, end * 1000 - 60_000, nowMs);
    const fo = clamp((60 - R) / 60, 0, 1);
    mean = fo * (obs == null ? p : obs) + (1 - fo) * p;
    eff = Math.pow(Math.max(R, 0), 3) / (3 * 3600);
  }
  const sigSec = sigmaMin / Math.sqrt(60);
  const sd = Math.max(sigSec * Math.sqrt(Math.max(eff, 0.05)) * p, 0.5);
  const z = (mean - o.v) / sd;
  return { pUp: clamp(normCdf(z), 0.01, 0.99), z, sd, mean, R, open: o.v, approx: o.approx, sigSec };
}

/** Polymarket taker fee per share on BTC 5-minute markets: 0.05 × p × (1 − p) USDC (makers pay nothing). */
export const takerFee = (price: number) => 0.05 * price * (1 - price);

export type EdgeClass = "good" | "meh" | "bad";

export interface Verdict {
  /** side shown in big letters */
  side: "UP" | "DOWN";
  flip: boolean;
  confidence: string;
  edgeClass: EdgeClass;
  edgeText: string;
}

/** Compare the model probability with Polymarket asks and describe the value. */
export function verdict(pUp: number, book: Book | null): Verdict {
  const pDn = 1 - pUp;
  const lean = Math.abs(pUp - 0.5);
  const confidence = lean < 0.06 ? "coin flip" : lean < 0.17 ? "slight lean" : lean < 0.32 ? "likely" : "strong";
  const fav: "UP" | "DOWN" = pUp >= 0.5 ? "UP" : "DOWN";
  let side = fav;
  let edgeClass: EdgeClass = "meh";
  let edgeText: string;
  if (book && (book.up.ask != null || book.down.ask != null)) {
    const evU = book.up.ask != null ? pUp - book.up.ask - takerFee(book.up.ask) : -1;
    const evD = book.down.ask != null ? pDn - book.down.ask - takerFee(book.down.ask) : -1;
    const bestSide: "UP" | "DOWN" = evU >= evD ? "UP" : "DOWN";
    const ev = Math.max(evU, evD);
    const cents = (ev * 100).toFixed(0);
    if (ev > 0.05) {
      edgeClass = "good";
      side = bestSide;
      const ask = side === "UP" ? book.up.ask! : book.down.ask!;
      const fair = side === "UP" ? pUp : pDn;
      edgeText = `Value: buy ${side} at ${ask.toFixed(2)}: model fair ${fair.toFixed(2)}, edge +${cents}¢ per share after fee`;
    } else if (ev > 0.01) {
      edgeText = `Value: thin, ${bestSide} is only +${cents}¢ under fair. The market already prices the ${fav} lean in.`;
    } else if (book.up.ask == null || book.down.ask == null) {
      edgeClass = "bad";
      edgeText = `Value: none. Nobody is selling ${book.up.ask == null ? "UP" : "DOWN"} and the other side is overpriced.`;
    } else {
      edgeClass = "bad";
      edgeText = `Value: none. Both sides cost more than model fair price. ${fav} is more likely, but overpriced.`;
    }
  } else {
    edgeText = "Value: Polymarket prices unavailable, model view only.";
  }
  const flip = lean < 0.06 && edgeClass !== "good";
  return { side, flip, confidence, edgeClass, edgeText };
}
