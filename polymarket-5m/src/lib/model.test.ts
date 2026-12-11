import { describe, expect, it } from "vitest";
import { normCdf } from "./math";
import { calcSigma, openRef, predict, twap, verdict } from "./model";
import type { Candle, Tick } from "./types";

const START = 1_797_018_000; // multiple of 300

function flatCandles(n: number, price: number, endTime = START + 120): Candle[] {
  const out: Candle[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = endTime - i * 60;
    const wiggle = (i % 2 === 0 ? 1 : -1) * price * 0.0005;
    out.push({ time: t, open: price, high: price + Math.abs(wiggle), low: price - Math.abs(wiggle), close: price + wiggle, volume: 1 });
  }
  return out;
}

function ticksAround(price: number, fromS: number, toS: number, stepMs = 1000): Tick[] {
  const out: Tick[] = [];
  for (let t = fromS * 1000; t <= toS * 1000; t += stepMs) out.push({ t, p: price });
  return out;
}

describe("normCdf", () => {
  it("is symmetric around zero", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3);
  });
});

describe("twap", () => {
  it("returns the constant price for constant ticks", () => {
    const ticks = ticksAround(100, START - 60, START);
    expect(twap(ticks, (START - 60) * 1000, START * 1000)).toBeCloseTo(100, 9);
  });
  it("is time weighted, not tick weighted", () => {
    const ticks: Tick[] = [
      { t: 0, p: 100 },
      { t: 30_000, p: 200 },
      { t: 31_000, p: 200 },
      { t: 32_000, p: 200 },
    ];
    // 100 for 30s, 200 for 30s
    expect(twap(ticks, 0, 60_000)).toBeCloseTo(150, 9);
  });
  it("returns null on poor coverage", () => {
    expect(twap([{ t: 0, p: 1 }, { t: 1, p: 1 }], 0, 60_000)).toBeNull();
  });
});

describe("openRef", () => {
  it("prefers tick TWAP and flags candle fallback as approx", () => {
    const candles = flatCandles(30, 50_000);
    const ticks = ticksAround(50_100, START - 60, START);
    expect(openRef(candles, ticks, START)).toEqual({ v: 50_100, approx: false });
    const fallback = openRef(candles, [], START);
    expect(fallback?.approx).toBe(true);
    expect(fallback?.v).toBeCloseTo(50_000, -2);
  });
});

describe("predict", () => {
  const candles = flatCandles(60, 50_000);
  const ticks = ticksAround(50_000, START - 60, START);
  const sigmaMin = calcSigma(candles);

  it("leans up when price is above the open and down when below", () => {
    const base = { candles, ticks, sigmaMin, start: START, end: START + 300, nowMs: (START + 150) * 1000 };
    const up = predict({ ...base, lastPx: 50_040 })!;
    const down = predict({ ...base, lastPx: 49_960 })!;
    expect(up.pUp).toBeGreaterThan(0.5);
    expect(down.pUp).toBeLessThan(0.5);
    expect(up.pUp + down.pUp).toBeCloseTo(1, 2);
  });

  it("gets more certain as time runs out at the same distance", () => {
    const early = predict({ candles, ticks, sigmaMin, lastPx: 50_030, start: START, end: START + 300, nowMs: (START + 30) * 1000 })!;
    const late = predict({ candles, ticks, sigmaMin, lastPx: 50_030, start: START, end: START + 300, nowMs: (START + 280) * 1000 })!;
    expect(late.pUp).toBeGreaterThan(early.pUp);
  });

  it("clamps to [0.01, 0.99]", () => {
    const p = predict({ candles, ticks, sigmaMin, lastPx: 60_000, start: START, end: START + 300, nowMs: (START + 290) * 1000 })!;
    expect(p.pUp).toBe(0.99);
  });

  it("returns null without an open reference", () => {
    expect(predict({ candles: [], ticks: [], sigmaMin, lastPx: 1, start: START, end: START + 300, nowMs: START * 1000 })).toBeNull();
  });
});

describe("verdict", () => {
  const book = (upAsk: number | null, downAsk: number | null) => ({
    up: { bid: null, ask: upAsk, mid: upAsk },
    down: { bid: null, ask: downAsk, mid: downAsk },
    t: 0,
  });
  it("recommends the underpriced side even when it is not the favourite", () => {
    const v = verdict(0.7, book(0.85, 0.16));
    expect(v.side).toBe("DOWN");
    expect(v.edgeClass).toBe("good");
  });
  it("shows the favourite when there is no value", () => {
    const v = verdict(0.7, book(0.72, 0.31));
    expect(v.side).toBe("UP");
    expect(v.edgeClass).toBe("bad");
  });
  it("flags a coin flip", () => {
    expect(verdict(0.52, null).flip).toBe(true);
  });
});
