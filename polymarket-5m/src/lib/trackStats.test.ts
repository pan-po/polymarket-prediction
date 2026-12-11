import { describe, expect, it } from "vitest";
import { summarize, tierOf, toCsv, type TrackEntry } from "./trackStats";

const rec = (pUp: number, upAsk: number, downAsk: number) => ({ at: 0, pUp, upBid: null, upAsk, downBid: null, downAsk });

const entries: TrackEntry[] = [
  { start: 300, slug: "a", pre: rec(0.65, 0.5, 0.5), call: rec(0.7, 0.6, 0.4), proxyResult: "Up", result: "Up", resolvedAt: 1 },
  { start: 600, slug: "b", pre: rec(0.35, 0.5, 0.5), call: rec(0.3, 0.3, 0.7), proxyResult: "Up", result: "Up", resolvedAt: 1 },
  { start: 900, slug: "c", pre: rec(0.52, 0.5, 0.5), call: null, proxyResult: "Down", result: null, resolvedAt: null },
  { start: 1200, slug: "d", pre: null, call: rec(0.58, 0.55, 0.45), proxyResult: null, result: null, resolvedAt: null },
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
    const preAll = s.pre.find((t) => t.tier === "all")!;
    expect(preAll.n).toBe(3);
    expect(preAll.hits).toBe(1); // a right, b wrong, c (coin flip, proxy Down) wrong
    const preStrong = s.pre.find((t) => t.tier === "strong")!;
    expect(preStrong.n).toBe(2);
    expect(preStrong.hits).toBe(1);
    // a: win at 0.50 -> 1 - 0.5 - fee(0.5)=0.0125 ; b: loss at 0.50 -> -0.5125
    expect(preStrong.pnl).toBeCloseTo(0.4875 - 0.5125, 6);
    const callAll = s.call.find((t) => t.tier === "all")!;
    expect(callAll.n).toBe(2); // d has no result yet
  });

  it("exports csv with one row per entry", () => {
    const csv = toCsv(entries);
    expect(csv.split("\n").filter(Boolean)).toHaveLength(5);
    expect(csv.split("\n")[1]).toContain("btc-updown".length ? "a" : "");
  });
});
