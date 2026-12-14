import { takerFee } from "./model";
import { FORECAST_MARKS, type ForecastSet, type Horizon, type Mark } from "./points";

/** Smallest edge (probability minus ask minus fee, per share) worth trading. */
export const MIN_EDGE = 0.04;

/** One recorded session, written by the server-side tracker. */
export interface TrackEntry {
  start: number;
  slug: string;
  /** call locked a few seconds after the start */
  call: CallRecord | null;
  /** point forecasts made this session (start, 1:00, 2:00, 3:00) and what the price then did */
  fc?: ForecastRecord;
  /** Coinbase proxy result, filled right after the session ends */
  proxyResult: "Up" | "Down" | null;
  /** official Polymarket result, filled once the market resolves */
  result: "Up" | "Down" | null;
  resolvedAt: number | null;
}

export interface ForecastRecord {
  marks: ForecastSet;
  /** traded price at 3:00 and 4:00, and the 4:00-5:00 TWAP that closes the session */
  actual: Partial<Record<Horizon, number>>;
}

export interface CallRecord {
  /** unix ms when the call was made */
  at: number;
  pUp: number;
  upBid: number | null;
  upAsk: number | null;
  downBid: number | null;
  downAsk: number | null;
}

export type Tier = "coin flip" | "moderate" | "strong";
export type Bucket = Tier | "all" | "edge";

export function tierOf(pUp: number): Tier {
  const lean = Math.abs(pUp - 0.5);
  return lean >= 0.1 ? "strong" : lean >= 0.05 ? "moderate" : "coin flip";
}

export interface TierStats {
  tier: Bucket;
  n: number;
  hits: number;
  accuracy: number | null;
  /** simulated: buy the called side at the recorded ask, pay the taker fee, win $1 if right */
  trades: number;
  pnl: number;
  pnlPerTrade: number | null;
}

/** How one forecast mark did over the sessions where every mark was made. */
export interface MarkStats {
  mark: Mark;
  n: number;
  /** the 5:00 target's side (above or below the open) matched the result */
  hits: number;
  accuracy: number | null;
  /** mean squared error of the 5:00 probability; 0.25 is a coin flip, lower is better */
  brier: number | null;
  /** mean absolute error in dollars of the predicted level, per target, where it was predicted */
  mae: Partial<Record<Horizon, number>>;
}

export interface TrackSummary {
  recorded: number;
  resolved: number;
  call: TierStats[];
  /** sessions where all four forecasts exist and the result is known */
  forecastSessions: number;
  forecasts: MarkStats[];
}

export function outcomeOf(e: TrackEntry): "Up" | "Down" | null {
  return e.result ?? e.proxyResult;
}

/** Per-share edge of the called side: its probability minus the ask and the taker fee. */
export function edgeOf(c: CallRecord): number | null {
  const ask = c.pUp >= 0.5 ? c.upAsk : c.downAsk;
  if (ask == null || ask >= 0.99) return null;
  return (c.pUp >= 0.5 ? c.pUp : 1 - c.pUp) - ask - takerFee(ask);
}

function statsFor(entries: TrackEntry[], pick: (e: TrackEntry) => CallRecord | null): TierStats[] {
  const buckets: Bucket[] = ["all", "edge", "strong", "moderate", "coin flip"];
  return buckets.map((tier) => {
    let n = 0;
    let hits = 0;
    let trades = 0;
    let pnl = 0;
    for (const e of entries) {
      const c = pick(e);
      const y = outcomeOf(e);
      if (!c || !y) continue;
      if (tier === "edge") {
        // the rule worth following: not a coin flip, and the market price leaves room after the fee
        const edge = edgeOf(c);
        if (tierOf(c.pUp) === "coin flip" || edge == null || edge < MIN_EDGE) continue;
      } else if (tier !== "all" && tierOf(c.pUp) !== tier) continue;
      const side = c.pUp >= 0.5 ? "Up" : "Down";
      const win = side === y;
      n++;
      if (win) hits++;
      const ask = side === "Up" ? c.upAsk : c.downAsk;
      if (ask != null && ask < 0.99) {
        trades++;
        pnl += (win ? 1 : 0) - ask - takerFee(ask);
      }
    }
    return { tier, n, hits, accuracy: n ? hits / n : null, trades, pnl, pnlPerTrade: trades ? pnl / trades : null };
  });
}

/** P(close above open) of a forecast's 5:00 target. */
export const closeP = (f: ForecastSet[Mark]) => f?.targets.find((t) => t.at === 300)?.pAbove ?? null;

function forecastStats(entries: TrackEntry[]): { sessions: number; marks: MarkStats[] } {
  const rows = entries.filter((e) => outcomeOf(e) && e.fc && FORECAST_MARKS.every((m) => closeP(e.fc!.marks[m]) != null));
  const marks = FORECAST_MARKS.map((mark): MarkStats => {
    let hits = 0;
    let sq = 0;
    const err: Partial<Record<Horizon, { sum: number; n: number }>> = {};
    for (const e of rows) {
      const f = e.fc!.marks[mark]!;
      const up = outcomeOf(e) === "Up";
      const p = closeP(f)!;
      if (p >= 0.5 === up) hits++;
      sq += (p - (up ? 1 : 0)) ** 2;
      for (const t of f.targets) {
        const a = e.fc!.actual[t.at];
        if (a == null) continue;
        const slot = (err[t.at] ??= { sum: 0, n: 0 });
        slot.sum += Math.abs(t.mean - a);
        slot.n++;
      }
    }
    const mae: MarkStats["mae"] = {};
    for (const [h, v] of Object.entries(err)) if (v.n) mae[Number(h) as Horizon] = v.sum / v.n;
    return { mark, n: rows.length, hits, accuracy: rows.length ? hits / rows.length : null, brier: rows.length ? sq / rows.length : null, mae };
  });
  return { sessions: rows.length, marks };
}

export function summarize(entries: TrackEntry[]): TrackSummary {
  const fc = forecastStats(entries);
  return {
    recorded: entries.length,
    resolved: entries.filter((e) => outcomeOf(e)).length,
    call: statsFor(entries, (e) => e.call),
    forecastSessions: fc.sessions,
    forecasts: fc.marks,
  };
}

export function toCsv(entries: TrackEntry[]): string {
  const head = [
    "start", "utc", "slug", "call_pUp", "call_upAsk", "call_downAsk", "proxy_result", "result", "call_hit",
    ...FORECAST_MARKS.flatMap((m) => [`f${m}_p_close`, `f${m}_hit`]),
    "price_3m", "price_4m", "close_twap",
  ];
  const rows = entries.map((e) => {
    const y = outcomeOf(e);
    const hit = (p: number | null) => (p != null && y ? ((p >= 0.5 ? "Up" : "Down") === y ? 1 : 0) : "");
    return [
      e.start, new Date(e.start * 1000).toISOString(), e.slug,
      e.call?.pUp.toFixed(4) ?? "", e.call?.upAsk ?? "", e.call?.downAsk ?? "",
      e.proxyResult ?? "", e.result ?? "", hit(e.call?.pUp ?? null),
      ...FORECAST_MARKS.flatMap((m) => {
        const p = closeP(e.fc?.marks[m]);
        return [p == null ? "" : p.toFixed(4), hit(p)];
      }),
      e.fc?.actual[180] ?? "", e.fc?.actual[240] ?? "", e.fc?.actual[300] ?? "",
    ].join(",");
  });
  return [head.join(","), ...rows].join("\n") + "\n";
}
