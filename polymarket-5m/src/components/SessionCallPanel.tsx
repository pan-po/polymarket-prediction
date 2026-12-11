import { pct } from "@/lib/format";
import { takerFee } from "@/lib/model";
import type { SessionModel } from "@/lib/sessionCall";
import type { Book } from "@/lib/types";
import type { View } from "@/lib/view";

const LABELS: Record<string, string> = {
  twap_gap: "last price vs open reference",
  r1: "last 1-min return",
  r3: "last 3-min return",
  r5: "last 5-min return",
  r15: "last 15-min return",
  r30: "last 30-min return",
  r60: "last 60-min return",
  body: "last candle body",
  upper_wick: "last candle upper wick",
  lower_wick: "last candle lower wick",
  upper_wick3: "3-candle upper wick",
  lower_wick3: "3-candle lower wick",
  vwap30_gap: "price vs 30-min VWAP",
  vwap60_gap: "price vs 60-min VWAP",
  ema9_gap: "price vs EMA 9",
  ema21_gap: "price vs EMA 21",
  ema_cross: "EMA 9/21 cross",
  rsi14: "RSI 14",
  range_pos30: "position in 30-min range",
  vol15: "15-min volatility",
  vol60: "60-min volatility",
  vol_ratio: "volatility pickup",
  vol_spike: "volume spike",
  hod_sin: "time of day",
  hod_cos: "time of day",
  weekend: "weekend",
  s1: "last session result",
  s2: "session before last",
  s3: "3 sessions ago",
  s4: "4 sessions ago",
  s5: "5 sessions ago",
  s6: "6 sessions ago",
  ups6: "ups in last 6 sessions",
  ups12: "ups in last 12 sessions",
  streak: "session streak",
  sess_r1: "last session move",
  sess_r2: "move 2 sessions ago",
};

/** Historical hit rate by confidence bucket, from the out-of-sample calibration table. */
function tier(pUp: number): { label: string; hint: string } {
  const lean = Math.abs(pUp - 0.5);
  if (lean >= 0.1) return { label: "strong", hint: "this bucket was right about 64% of the time in testing" };
  if (lean >= 0.05) return { label: "moderate", hint: "this bucket was right about 56% of the time in testing" };
  return { label: "coin flip", hint: "this bucket was right about 50% of the time in testing, skip it" };
}

function EarlyCall({ view, nextUpMid }: { view: View; nextUpMid: number | null }) {
  const nc = view.nextCall;
  if (!nc) return null;
  const side = nc.pUp >= 0.5 ? "UP" : "DOWN";
  const pSide = nc.pUp >= 0.5 ? nc.pUp : 1 - nc.pUp;
  const t = tier(nc.pUp);
  const mid = nextUpMid == null ? null : side === "UP" ? nextUpMid : 1 - nextUpMid;
  const cost = mid == null ? null : mid + 0.01;
  const edge = cost == null ? null : pSide - cost - takerFee(cost);
  return (
    <div className={`edge ${t.label === "coin flip" ? "bad" : edge != null && edge > 0.04 ? "good" : "meh"}`} style={{ marginTop: 10 }}>
      Next session, {Math.ceil(view.R)}s to start: {t.label === "coin flip" ? "SKIP" : side} {pct(pSide)} ({t.label})
      {cost != null ? ` · next ${side} trades near ${cost.toFixed(2)} → ${edge! >= 0 ? "+" : ""}${(edge! * 100).toFixed(0)}¢ after fee` : ""}
      . Preliminary: the last candle is still forming.
    </div>
  );
}

export function SessionCallPanel({ view, book, model, nextUpMid }: { view: View | null; book: Book | null; model: SessionModel; nextUpMid: number | null }) {
  const call = view?.call ?? null;
  if (!call) {
    return (
      <div className="panel verdict">
        <h2>Session call (locked at start)</h2>
        <div className="side flat">…</div>
        <div className="conf">{view ? "Computing from the last 12 hours of candles" : "Waiting for data"}</div>
        {view && <EarlyCall view={view} nextUpMid={nextUpMid} />}
      </div>
    );
  }
  const pUp = call.pUp;
  const side = pUp >= 0.5 ? "UP" : "DOWN";
  const pSide = pUp >= 0.5 ? pUp : 1 - pUp;
  const t = tier(pUp);
  const ask = book ? (side === "UP" ? book.up.ask : book.down.ask) : null;
  const edge = ask != null ? pSide - ask - takerFee(ask) : null;
  const sideClass = t.label === "coin flip" ? "flat" : side.toLowerCase();
  return (
    <div className="panel verdict">
      <h2>Session call (locked at start)</h2>
      <div className={`side ${sideClass}`}>{t.label === "coin flip" ? "SKIP" : side}</div>
      <div className="conf">
        {side} {pct(pSide)} · {t.label} · {t.hint}
      </div>
      <div className="problabels">
        <span className="num">UP {pct(pUp)}</span>
        <span className="num">DOWN {pct(1 - pUp)}</span>
      </div>
      <div className="probbar">
        <div className="u" style={{ width: `${pUp * 100}%` }} />
        <div className="d" />
      </div>
      {view!.R > 240 ? (
        <div className={`edge ${edge == null ? "meh" : edge > 0.04 ? "good" : edge > 0 ? "meh" : "bad"}`}>
          {edge == null
            ? "Polymarket ask not available yet"
            : `${side} ask ${ask!.toFixed(2)} vs call ${pSide.toFixed(2)}: ${edge >= 0 ? "+" : ""}${(edge * 100).toFixed(0)}¢ per share after fee`}
        </div>
      ) : (
        <div className="edge meh">Made at the start. The market has moved on since; see the live odds below.</div>
      )}
      <div className="note" style={{ textAlign: "left" }}>
        Why: {call.drivers.slice(0, 3).map((d) => `${LABELS[d.feature] ?? d.feature} (${d.contribution >= 0 ? "up" : "down"})`).join(", ")}.
        Model trained on {model.trained_sessions.toLocaleString()} sessions, {pct(model.test_accuracy)} out-of-sample accuracy overall.
      </div>
      {view && <EarlyCall view={view} nextUpMid={nextUpMid} />}
    </div>
  );
}
