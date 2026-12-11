import { ema } from "./math";
import { twap } from "./model";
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
  /** early call for the NEXT session, available in the last seconds of this one */
  nextCall: SessionCall | null;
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
  nextCall: SessionCall | null;
}): View {
  const { nowMs, session, candles, ticks, lastPx, sigmaMin, pred, call, nextCall } = args;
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
    nextCall,
    sigmaMin,
    twapNow: twap(ticks, nowMs - 60_000, nowMs),
    momentum,
    move5,
  };
}
