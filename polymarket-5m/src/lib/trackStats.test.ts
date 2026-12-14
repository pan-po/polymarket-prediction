import { describe, expect, it } from "vitest";
import { pointForecast } from "./points";
import { edgeOf, summarize, tierOf, toCsv, type TrackEntry } from "./trackStats";

const rec = (pUp: number, upAsk: number, downAsk: number) => ({ at: 0, pUp, upBid: null, upAsk, downBid: null, downAsk });

const entries: TrackEntry[] = [
  { start: 300, slug: "a", call: rec(0.7, 0.6, 0.4), proxyResult: "Up", result: "Up", resolvedAt: 1 },
  { start: 600, slug: "b", call: rec(0.3, 0.3, 0.7), proxyResult: "Up", result: "Up", resolvedAt: 1 },
  { start: 900, slug: "c", call: null, proxyResult: "Down", result: null, resolvedAt: null },
  { start: 1200, slug: "d", call: rec(0.58, 0.55, 0.45), proxyResult: null, result: null, resolvedAt: null },
];

describe("trackStats", () => {
  it("assigns tiers", () => {
    expect(tierOf(0.5)).toBe("coin flip");
    expect(tierOf(0.56)).toBe("moderate");
    expect(tierOf(0.62)).toBe("strong");
    expect(tierOf(0.38)).toBe("strong");
  });

  it("scores accuracy and simulated pnl per tier, using the proxy result until the official one arrives", () => {
    const s = summarize(entries);
    expect(s.recorded).toBe(4);
    expect(s.resolved).toBe(3);
    const all = s.call.find((t) => t.tier === "all")!;
    expect(all.n).toBe(2); // c has no call, d has no result yet
    const strong = s.call.find((t) => t.tier === "strong")!;
    expect(strong.hits).toBe(1);
    // a: Up at ask 0.60 wins -> 1 - 0.6 - fee(0.6)=0.012 ; b: Down at ask 0.70 loses -> -0.7 - fee(0.7)=0.0105
    expect(strong.pnl).toBeCloseTo(0.388 - 0.7105, 6);
  });

  it("measures the edge of the called side and gates the trade rule on it", () => {
    expect(edgeOf(rec(0.7, 0.6, 0.4)!)).toBeCloseTo(0.1 - 0.012, 6);
    expect(edgeOf(rec(0.3, 0.3, 0.7)!)).toBeCloseTo(0 - 0.0105, 6); // called Down at 0.70 against a 0.70 chance
    const edge = summarize(entries).call.find((t) => t.tier === "edge")!;
    expect(edge.n).toBe(1); // only a clears 4 cents
    expect(edge.hits).toBe(1);
  });

  it("compares forecast marks on sessions that have all four", () => {
    const marks = (p: number) => {
      const f = pointForecast({ px: 100, open: 100, sigmaMin: 0.001, elapsed: 3, pUp: p });
      return { 0: f, 60: f, 120: f, 180: f };
    };
    const full: TrackEntry[] = [
      { start: 300, slug: "a", call: null, proxyResult: "Up", result: "Up", resolvedAt: 1, fc: { marks: marks(0.7), actual: { 180: 100, 240: 101 } } },
      { start: 600, slug: "b", call: null, proxyResult: "Up", result: "Up", resolvedAt: 1, fc: { marks: marks(0.3), actual: {} } },
      { start: 900, slug: "c", call: null, proxyResult: "Up", result: "Up", resolvedAt: 1, fc: { marks: { 0: marks(0.7)[0] }, actual: {} } },
    ];
    const s = summarize(full);
    expect(s.forecastSessions).toBe(2); // c is missing the re-forecasts
    const start = s.forecasts.find((m) => m.mark === 0)!;
    expect(start.hits).toBe(1);
    expect(start.brier).toBeCloseTo((0.09 + 0.49) / 2, 3);
    expect(start.mae[240]).toBeGreaterThanOrEqual(0); // only session a has a 4:00 price
  });

  it("exports csv with one row per entry", () => {
    const csv = toCsv(entries);
    expect(csv.split("\n").filter(Boolean)).toHaveLength(5);
    const cols = csv.split("\n")[0].split(",").length;
    for (const row of csv.split("\n").filter(Boolean)) expect(row.split(",")).toHaveLength(cols);
  });
});
