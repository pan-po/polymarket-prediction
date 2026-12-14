import { describe, expect, it } from "vitest";
import { normCdf, normInv } from "./math";
import { pointForecast, priceAt } from "./points";

describe("normInv", () => {
  it("inverts normCdf", () => {
    for (const z of [-2.5, -1, -0.3, 0, 0.3, 1, 2.5]) expect(normInv(normCdf(z))).toBeCloseTo(z, 5);
    expect(normInv(0.5)).toBeCloseTo(0, 9);
  });
});

describe("pointForecast", () => {
  const base = { px: 90_000, open: 90_000, sigmaMin: 0.0005, elapsed: 3 };

  it("is flat with a coin-flip call and widens with the horizon", () => {
    const f = pointForecast({ ...base, pUp: 0.5 });
    expect(f.targets.map((t) => t.at)).toEqual([180, 240, 300]);
    for (const t of f.targets) {
      expect(t.mean).toBeCloseTo(90_000, 6);
      expect(t.pAbove).toBeCloseTo(0.5, 6);
    }
    expect(f.targets[0].sd).toBeLessThan(f.targets[1].sd);
    // the 5:00 reference is a TWAP, so its band is narrower than a 5:00 spot would be
    expect(f.targets[2].sd).toBeLessThan(f.targets[1].sd * Math.sqrt(297 / 237));
    expect(f.driftPerSec).toBe(0);
  });

  it("tilts the 5:00 target so its P(above open) matches the call", () => {
    const f = pointForecast({ ...base, pUp: 0.6 });
    const t5 = f.targets.find((t) => t.at === 300)!;
    expect(t5.pAbove).toBeCloseTo(0.6, 4);
    expect(f.driftPerSec).toBeGreaterThan(0);
    const means = f.targets.map((t) => t.mean);
    expect(means[0]).toBeLessThan(means[1]);
    expect(means[1]).toBeLessThan(means[2]);
    const d = pointForecast({ ...base, pUp: 0.4 });
    expect(d.targets.find((t) => t.at === 300)!.pAbove).toBeCloseTo(0.4, 4);
    expect(d.driftPerSec).toBeLessThan(0);
  });

  it("accounts for the current distance from the open", () => {
    // price already $40 above the open with a coin-flip call: drift pulls back toward the open
    const f = pointForecast({ ...base, px: 90_040, pUp: 0.5 });
    expect(f.targets.find((t) => t.at === 300)!.mean).toBeCloseTo(90_000, 6);
  });

  it("re-forecasts at 3:00 with only the 4:00 and 5:00 targets and a carried drift", () => {
    const f = pointForecast({ px: 90_100, open: 90_000, sigmaMin: 0.0005, elapsed: 180, driftPerSec: 0.1 });
    expect(f.targets.map((t) => t.at)).toEqual([240, 300]);
    expect(f.targets[0].mean).toBeCloseTo(90_100 + 0.1 * 60, 9);
    expect(f.targets[1].mean).toBeCloseTo(90_100 + 0.1 * 90, 9);
    expect(f.pUp).toBeNull();
    for (const t of f.targets) expect(t.pAbove).toBeGreaterThan(0.5);
  });
});

describe("priceAt", () => {
  const ticks = [
    { t: 1_000, p: 1 },
    { t: 5_000, p: 2 },
    { t: 30_000, p: 3 },
  ];
  it("returns the last tick at or before the moment", () => {
    expect(priceAt(ticks, 5_000)).toBe(2);
    expect(priceAt(ticks, 6_000)).toBe(2);
    expect(priceAt(ticks, 31_000)).toBe(3);
  });
  it("gives up when the last tick is stale or missing", () => {
    expect(priceAt(ticks, 25_000)).toBeNull();
    expect(priceAt(ticks, 500)).toBeNull();
    expect(priceAt([], 500)).toBeNull();
  });
});

describe("forecast schedule", () => {
  it("waits for the call, then re-forecasts once at 1:00, 2:00 and 3:00", async () => {
    const { dueMark } = await import("./points");
    expect(dueMark(1, {}, true)).toBeNull();
    expect(dueMark(4, {}, false)).toBeNull();
    expect(dueMark(4, {}, true)).toBe(0);
    expect(dueMark(11, {}, false)).toBe(0); // no call after 10 s: forecast without drift
    const f = pointForecast({ px: 1, open: 1, sigmaMin: 0.001, elapsed: 4 });
    expect(dueMark(30, { 0: f }, true)).toBeNull();
    expect(dueMark(61, { 0: f }, true)).toBe(60);
    expect(dueMark(61, { 0: f, 60: f }, true)).toBeNull();
    expect(dueMark(125, { 0: f, 60: f }, true)).toBe(120);
    expect(dueMark(185, { 0: f, 60: f, 120: f }, true)).toBe(180);
    expect(dueMark(245, { 0: f, 60: f, 120: f }, true)).toBeNull(); // the 3:00 window has closed
    // the tracker refuses forecasts made long after their mark, but still reaches the later marks
    expect(dueMark(75, {}, false, 25)).toBe(60);
    expect(dueMark(95, {}, false, 25)).toBeNull();
  });
});
