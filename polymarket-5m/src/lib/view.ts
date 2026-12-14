import { ema } from "./math";
import { twap } from "./model";
import { POINT_HORIZONS, priceAt, type ForecastSet, type Horizon } from "./points";
import type { SessionCall } from "./sessionCall";
import type { Candle, Prediction, Session, Tick } from "./types";

/** Everything the panels render for one 250 ms frame. */
export interface View {
  nowMs: number;
  session: Session;
  /** seconds remaining in the session */
  R: number;
  lastPx: number | null;
  pred: Prediction | null;
  /** locked call made from information available at the session start */
  call: SessionCall | null;
  /** point forecasts made this session: at the start, then re-forecasts at 1:00, 2:00 and 3:00 */
  forecasts: ForecastSet;
  /** traded price at the 3:00 and 4:00 marks once they have passed */
  pointActuals: Partial<Record<Horizon, number>>;
  sigmaMin: number;
  twapNow: number | null;
  /** EMA 9 minus EMA 21 on 1-minute closes */
  momentum: number | null;
  move5: { abs: number; rel: number } | null;
}

export function buildView(args: {
  nowMs: number;
  session: Session;
  candles: Candle[];
  ticks: Tick[];
  lastPx: number | null;
  sigmaMin: number;
  pred: Prediction | null;
  call: SessionCall | null;
  forecasts: ForecastSet;
}): View {
  const { nowMs, session, candles, ticks, lastPx, sigmaMin, pred, call, forecasts } = args;
  const pointActuals: View["pointActuals"] = {};
  for (const h of POINT_HORIZONS) {
    if (h === 300) continue; // the close is a TWAP, judged by the track record instead
    const atMs = (session.start + h) * 1000;
    if (nowMs < atMs) continue;
    const p = priceAt(ticks, atMs);
    if (p != null) pointActuals[h] = p;
  }
  let momentum: number | null = null;
  let move5: View["move5"] = null;
  if (candles.length > 30 && lastPx != null) {
    const closes = candles.slice(-60).map((c) => c.close);
    momentum = ema(closes, 9) - ema(closes, 21);
    const p5 = candles[candles.length - 6];
    if (p5) move5 = { abs: lastPx - p5.open, rel: (lastPx - p5.open) / p5.open };
  }
  return {
    nowMs,
    session,
    R: Math.max(0, session.end - nowMs / 1000),
    lastPx,
    pred,
    call,
    forecasts,
    pointActuals,
    sigmaMin,
    twapNow: twap(ticks, nowMs - 60_000, nowMs),
    momentum,
    move5,
  };
}
