// Point (price level) forecasts for fixed moments inside a session: 3:00, 4:00 and the
// 5:00 close. Made once at the start, then again at 1:00, 2:00 and 3:00 without replacing the first.
import { clamp, normCdf, normInv } from "./math";
import type { Tick } from "./types";

export const POINT_HORIZONS = [180, 240, 300] as const;
export type Horizon = (typeof POINT_HORIZONS)[number];

export interface PointTarget {
  /** seconds after the session start */
  at: Horizon;
  /** expected price; for 5:00 this is the close reference (60 s TWAP) */
  mean: number;
  /** one-sigma band in dollars */
  sd: number;
  /** probability the price at this moment is above the open reference */
  pAbove: number;
}

export interface PointForecast {
  /** seconds after the session start when the forecast was made */
  madeAt: number;
  /** price the forecast is anchored to */
  px: number;
  open: number;
  /** drift in dollars per second implied by the session call (0 when there is none) */
  driftPerSec: number;
  /** P(Up) the drift was derived from, when the forecast used the session call */
  pUp: number | null;
  targets: PointTarget[];
}

/** Seconds of variance left until a target. The 5:00 reference is a 60 s TWAP, so less (as in predict). */
const effSeconds = (at: Horizon, elapsed: number) => Math.max((at === 300 ? at - 40 : at) - elapsed, 0.05);
/** Seconds of drift until a target: the TWAP window is centred at 4:30. */
const meanSeconds = (at: Horizon, elapsed: number) => Math.max((at === 300 ? 270 : at) - elapsed, 0);

export interface PointForecastInput {
  px: number;
  open: number;
  /** per-minute relative volatility */
  sigmaMin: number;
  /** seconds since the session start */
  elapsed: number;
  /** session-call P(Up): the drift is chosen so the 5:00 target lands at this probability */
  pUp?: number | null;
  /** drift to carry forward instead (used by the 3:00 re-forecast) */
  driftPerSec?: number;
}

/**
 * Expected price and one-sigma band at each remaining horizon, from the live price,
 * the realized volatility and either a session-call probability or a given drift.
 */
export function pointForecast(input: PointForecastInput): PointForecast {
  const { px, open, sigmaMin, elapsed } = input;
  const sigSec = sigmaMin / Math.sqrt(60);
  const sdAt = (at: Horizon) => Math.max(sigSec * Math.sqrt(effSeconds(at, elapsed)) * px, 0.5);
  let drift = input.driftPerSec ?? 0;
  let pUp: number | null = null;
  if (input.pUp != null) {
    pUp = clamp(input.pUp, 0.02, 0.98);
    const total = open - px + sdAt(300) * normInv(pUp);
    drift = total / meanSeconds(300, elapsed);
  }
  const targets: PointTarget[] = [];
  for (const at of POINT_HORIZONS) {
    if (at <= elapsed) continue;
    const mean = px + drift * meanSeconds(at, elapsed);
    const sd = sdAt(at);
    targets.push({ at, mean, sd, pAbove: clamp(normCdf((mean - open) / sd), 0.01, 0.99) });
  }
  return { madeAt: elapsed, px, open, driftPerSec: drift, pUp, targets };
}

/** Seconds into the session when a forecast is made: 0 is the start forecast, the rest re-forecast. */
export const FORECAST_MARKS = [0, 60, 120, 180] as const;
export type Mark = (typeof FORECAST_MARKS)[number];
export type ForecastSet = Partial<Record<Mark, PointForecast>>;

export const markTitle = (m: Mark) => (m === 0 ? "Start forecast" : `${m / 60}:00 re-forecast`);

/**
 * The forecast that should be made now, if any. The start forecast waits a few seconds for the
 * session call (after 10 s it goes ahead without drift); each re-forecast has a one-minute window.
 * `maxLate` closes every window that many seconds after its mark, for the tracker, so a restart
 * mid-session never records a forecast that was made well after its moment.
 */
export function dueMark(elapsed: number, set: ForecastSet, haveCall: boolean, maxLate = Infinity): Mark | null {
  for (const m of FORECAST_MARKS) {
    if (set[m] || elapsed >= m + maxLate) continue;
    if (m === 0) {
      if (elapsed >= 3 && elapsed < 180 && (haveCall || elapsed >= 10)) return m;
    } else if (elapsed >= m && elapsed < m + 60) return m;
  }
  return null;
}

/** The start forecast takes its drift from the session call; every re-forecast carries that drift forward. */
export function makeForecast(
  m: Mark,
  set: ForecastSet,
  i: { px: number; open: number; sigmaMin: number; elapsed: number; pUp: number | null },
): PointForecast {
  const { px, open, sigmaMin, elapsed } = i;
  return m === 0
    ? pointForecast({ px, open, sigmaMin, elapsed, pUp: i.pUp })
    : pointForecast({ px, open, sigmaMin, elapsed, driftPerSec: set[0]?.driftPerSec ?? 0 });
}

/** Last traded price at or before `atMs`, when a tick exists within 15 s before it. */
export function priceAt(ticks: Tick[], atMs: number): number | null {
  let best: Tick | null = null;
  for (const t of ticks) {
    if (t.t > atMs) break;
    best = t;
  }
  return best && atMs - best.t <= 15_000 ? best.p : null;
}
