import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import model from "./sessionModel.json";
import { sessionCall, sessionFeatures, type SessionModel } from "./sessionCall";
import type { Candle } from "./types";

const CSV = path.resolve(__dirname, "../../research/data/candles_1m.csv");

function loadCandles(): Candle[] {
  const lines = readFileSync(CSV, "utf8").trim().split("\n").slice(1);
  return lines.map((l) => {
    const [time, low, high, open, close, volume] = l.split(",").map(Number);
    return { time, open, high, low, close, volume };
  });
}

const m = model as unknown as SessionModel & { fixtures: { t0: number; features: Record<string, number>; pUp: number }[] };

describe("sessionCall parity with the Python research model", () => {
  it("has a complete model", () => {
    expect(m.features.length).toBe(m.coef.length);
    expect(m.features.length).toBe(m.mean.length);
  });

  it.skipIf(!existsSync(CSV))("reproduces the Python features and probabilities on exported fixtures", () => {
    const candles = loadCandles();
    for (const fx of m.fixtures) {
      const f = sessionFeatures(candles, fx.t0);
      expect(f, `features at ${fx.t0}`).not.toBeNull();
      for (const name of m.features) {
        expect(f![name], `${name} at ${fx.t0}`).toBeCloseTo(fx.features[name], 5);
      }
      expect(sessionCall(f!, m).pUp).toBeCloseTo(fx.pUp, 5);
    }
  });
});
