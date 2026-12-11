import { fmtUsd, signed } from "@/lib/format";
import type { View } from "@/lib/view";

export function NumbersPanel({ view }: { view: View | null }) {
  const pred = view?.pred ?? null;
  const px = view?.lastPx ?? null;
  const d = pred && px != null ? px - pred.open : null;
  const sigma = view?.sigmaMin ?? null;
  const cls = (v: number | null) => `num ${v == null ? "" : v >= 0 ? "up" : "down"}`;
  return (
    <div className="panel">
      <h2>Numbers</h2>
      <dl className="kv">
        <dt>Price to beat (open TWAP)</dt>
        <dd className="num" title="~ means approximated from the 1-minute candle before the open because the page was not open yet">
          {pred ? `$${fmtUsd(pred.open)}${pred.approx ? " ~" : ""}` : "--"}
        </dd>
        <dt>Live price</dt>
        <dd className="num">{px != null ? `$${fmtUsd(px)}` : "--"}</dd>
        <dt>Last-60s TWAP (what resolves)</dt>
        <dd className="num">{view?.twapNow != null ? `$${fmtUsd(view.twapNow)}` : "--"}</dd>
        <dt>Distance from open</dt>
        <dd className={cls(d)}>{d != null ? `${signed(d)} $` : "--"}</dd>
        <dt>1-min volatility (σ)</dt>
        <dd className="num">{sigma != null && px != null ? `${(sigma * 100).toFixed(3)}% / min  ($${(sigma * px).toFixed(0)})` : "--"}</dd>
        <dt>Expected close ± 1σ</dt>
        <dd className="num">{pred ? `$${fmtUsd(pred.mean)}  ± ${pred.sd.toFixed(0)}` : "--"}</dd>
        <dt>Z-score</dt>
        <dd className="num">{pred ? pred.z.toFixed(2) : "--"}</dd>
        <dt>Momentum (EMA 9 vs 21, 1m)</dt>
        <dd className={cls(view?.momentum ?? null)}>
          {view?.momentum != null ? `${view.momentum > 0 ? "bullish +" : "bearish "}${view.momentum.toFixed(1)}` : "--"}
        </dd>
        <dt>Last 5 min move</dt>
        <dd className={cls(view?.move5?.abs ?? null)}>
          {view?.move5 ? `${signed(view.move5.abs)} (${signed(view.move5.rel * 100, 3)}%)` : "--"}
        </dd>
      </dl>
      <div className="note">
        P(Up) = Φ(distance ÷ expected movement over the time left). Prices are Coinbase spot; Chainlink&apos;s feed can
        differ by a few dollars, which matters when the distance is tiny.
      </div>
    </div>
  );
}
