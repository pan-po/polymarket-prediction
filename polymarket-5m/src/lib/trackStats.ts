import { takerFee } from "./model";

/** One recorded session, written by the server-side tracker. */
export interface TrackEntry {
  start: number;
  slug: string;
  /** early call made a few seconds before the start */
  pre: CallRecord | null;
  /** call locked a few seconds after the start */
  call: CallRecord | null;
  /** Coinbase proxy result, filled right after the session ends */
  proxyResult: "Up" | "Down" | null;
  /** official Polymarket result, filled once the market resolves */
  result: "Up" | "Down" | null;
  resolvedAt: number | null;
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

export function tierOf(pUp: number): Tier {
  const lean = Math.abs(pUp - 0.5);
  return lean >= 0.1 ? "strong" : lean >= 0.05 ? "moderate" : "coin flip";
}

export interface TierStats {
  tier: Tier | "all";
  n: number;
  hits: number;
  accuracy: number | null;
  /** simulated: buy the called side at the recorded ask, pay the taker fee, win $1 if right */
  trades: number;
  pnl: number;
  pnlPerTrade: number | null;
}

export interface TrackSummary {
  recorded: number;
  resolved: number;
  pre: TierStats[];
  call: TierStats[];
}

function outcomeOf(e: TrackEntry): "Up" | "Down" | null {
  return e.result ?? e.proxyResult;
}

function statsFor(entries: TrackEntry[], pick: (e: TrackEntry) => CallRecord | null): TierStats[] {
  const buckets: (Tier | "all")[] = ["all", "strong", "moderate", "coin flip"];
  return buckets.map((tier) => {
    let n = 0;
    let hits = 0;
    let trades = 0;
    let pnl = 0;
    for (const e of entries) {
      const c = pick(e);
      const y = outcomeOf(e);
      if (!c || !y) continue;
      if (tier !== "all" && tierOf(c.pUp) !== tier) continue;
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

export function summarize(entries: TrackEntry[]): TrackSummary {
  return {
    recorded: entries.length,
    resolved: entries.filter((e) => outcomeOf(e)).length,
    pre: statsFor(entries, (e) => e.pre),
    call: statsFor(entries, (e) => e.call),
  };
}

export function toCsv(entries: TrackEntry[]): string {
  const head = [
    "start", "utc", "slug", "pre_pUp", "pre_upAsk", "pre_downAsk", "call_pUp", "call_upAsk", "call_downAsk",
    "proxy_result", "result", "pre_hit", "call_hit",
  ];
  const rows = entries.map((e) => {
    const y = outcomeOf(e);
    const hit = (c: CallRecord | null) => (c && y ? ((c.pUp >= 0.5 ? "Up" : "Down") === y ? 1 : 0) : "");
    return [
      e.start, new Date(e.start * 1000).toISOString(), e.slug,
      e.pre?.pUp.toFixed(4) ?? "", e.pre?.upAsk ?? "", e.pre?.downAsk ?? "",
      e.call?.pUp.toFixed(4) ?? "", e.call?.upAsk ?? "", e.call?.downAsk ?? "",
      e.proxyResult ?? "", e.result ?? "", hit(e.pre), hit(e.call),
    ].join(",");
  });
  return [head.join(","), ...rows].join("\n") + "\n";
}
