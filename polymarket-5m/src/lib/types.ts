export interface Candle {
  /** Unix seconds, start of the minute */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Tick {
  /** Unix milliseconds */
  t: number;
  p: number;
}

export interface Session {
  /** Unix seconds, multiple of 300 */
  start: number;
  end: number;
  slug: string;
}

export interface MarketInfo {
  title: string;
  slug: string;
  upId: string | null;
  downId: string | null;
  liquidity: number;
  closed: boolean;
  /** "Up" | "Down" once resolved, otherwise null */
  resolved: "Up" | "Down" | null;
}

export interface BookSide {
  bid: number | null;
  ask: number | null;
  mid: number | null;
}

export interface Book {
  up: BookSide;
  down: BookSide;
  t: number;
}

export interface OpenRef {
  v: number;
  /** true when taken from a candle instead of tick-level TWAP */
  approx: boolean;
}

export interface Prediction {
  pUp: number;
  z: number;
  /** one-sigma uncertainty of the close reference, in dollars */
  sd: number;
  /** expected close reference */
  mean: number;
  /** seconds remaining */
  R: number;
  open: number;
  approx: boolean;
  /** per-second relative volatility */
  sigSec: number;
}

export type FeedStatus = "wait" | "ok" | "bad";
