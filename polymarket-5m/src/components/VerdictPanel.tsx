import { pct } from "@/lib/format";
import type { Verdict } from "@/lib/model";
import type { View } from "@/lib/view";

export function VerdictPanel({ view, verdict }: { view: View | null; verdict: Verdict | null }) {
  const pUp = view?.pred?.pUp ?? 0.5;
  const pDn = 1 - pUp;
  const sideClass = !verdict ? "flat" : verdict.flip ? "flat" : verdict.side.toLowerCase();
  return (
    <div className="panel verdict">
      <h2>Live odds (updates every second)</h2>
      <div className={`side ${sideClass}`}>{!verdict ? "—" : verdict.flip ? "FLIP" : verdict.side}</div>
      <div className="conf">
        {view?.pred && verdict
          ? `P(Up) ${pct(pUp)} · P(Down) ${pct(pDn)} · ${verdict.confidence}${view.pred.approx ? " · open ref approximated from candle" : ""}`
          : "Waiting for price data"}
      </div>
      <div className="problabels">
        <span className="num">UP {pct(pUp)}</span>
        <span className="num">DOWN {pct(pDn)}</span>
      </div>
      <div className="probbar">
        <div className="u" style={{ width: `${pUp * 100}%` }} />
        <div className="d" />
      </div>
      <div className={`edge ${verdict?.edgeClass ?? "meh"}`}>{verdict?.edgeText ?? "Value vs Polymarket price: waiting"}</div>
    </div>
  );
}
