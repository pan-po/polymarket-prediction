import { fmtUsd, pad, pct, signed } from "@/lib/format";
import type { Horizon, PointForecast } from "@/lib/points";
import type { View } from "@/lib/view";

const mmss = (sec: number) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;
const label = (at: Horizon) => (at === 300 ? "5:00 close" : mmss(at));

function Forecast({ title, f, open, actuals }: { title: string; f: PointForecast; open: number; actuals: View["pointActuals"] }) {
  const lean = f.pUp == null ? null : f.pUp >= 0.5 ? `UP ${pct(f.pUp)}` : `DOWN ${pct(1 - f.pUp)}`;
  const basis = lean ? ` · call ${lean}` : f.driftPerSec !== 0 ? " · keeps the start forecast's drift" : " · no drift";
  return (
    <div style={{ marginTop: 10 }}>
      <div className="summary" style={{ marginBottom: 6 }}>
        <span>
          <b>{title}</b> made at {mmss(f.madeAt)} from <span className="num">${fmtUsd(f.px)}</span>
          {basis}
        </span>
      </div>
      <div className="tbl">
        <table>
          <thead>
            <tr>
              <th>At</th>
              <th>Call</th>
              <th>Predicted</th>
              <th>vs open</th>
              <th>Actual</th>
            </tr>
          </thead>
          <tbody>
            {f.targets.map((t) => {
              const a = actuals[t.at];
              const d = t.mean - open;
              const up = t.pAbove >= 0.5;
              const pSide = up ? t.pAbove : 1 - t.pAbove;
              const weak = pSide < 0.53;
              return (
                <tr key={t.at}>
                  <td>{label(t.at)}</td>
                  <td>
                    <span className={`pcall ${weak ? "flat" : up ? "up" : "down"}`}>{up ? "UP" : "DOWN"}</span>{" "}
                    <span className="num" style={{ color: "var(--muted)" }}>{pct(pSide)}</span>
                  </td>
                  <td className="num">
                    ${fmtUsd(t.mean)} <span style={{ color: "var(--muted)" }}>± {t.sd.toFixed(0)}</span>
                  </td>
                  <td className={`num ${d >= 0 ? "up" : "down"}`}>{signed(d, 0)}</td>
                  <td className="num">
                    {a == null ? (
                      <span style={{ color: "var(--muted)" }}>{t.at === 300 ? "see track record" : "…"}</span>
                    ) : (
                      <>
                        <span className={a >= open ? "up" : "down"}>{a >= open ? "UP" : "DOWN"}</span> ${fmtUsd(a)}{" "}
                        <span style={{ color: "var(--muted)" }}>({signed(a - open, 0)} vs open)</span>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PointsPanel({ view }: { view: View | null }) {
  const elapsed = view ? 300 - view.R : 0;
  const open = view?.points?.open ?? view?.points2?.open ?? view?.points3?.open ?? view?.pred?.open ?? null;
  return (
    <div className="panel">
      <h2>Point forecasts (3:00 · 4:00 · 5:00, re-forecast at 2:00 and 3:00)</h2>
      {!view || open == null ? (
        <div className="note" style={{ marginTop: 0 }}>Waiting for the open reference</div>
      ) : (
        <>
          <div className="note" style={{ marginTop: 0 }}>
            Open reference <span className="num">${fmtUsd(open)}</span>. Each row is a call for that moment: UP means the
            price is expected above the open, DOWN below it, with the expected level ± 1σ. The 5:00 row is the close TWAP
            that resolves the market. A dim call under 53% is a coin flip.
          </div>
          {view.points ? (
            <Forecast title="Start forecast" f={view.points} open={open} actuals={view.pointActuals} />
          ) : (
            <div className="note">
              {elapsed < 180 ? "Start forecast locks a few seconds after the open" : "No start forecast this session (page opened after 3:00)"}
            </div>
          )}
          {view.points2 ? (
            <Forecast title="2:00 re-forecast" f={view.points2} open={open} actuals={view.pointActuals} />
          ) : (
            <div className="note">
              {elapsed < 120
                ? `2:00 re-forecast of the 3:00, 4:00 and 5:00 levels in ${mmss(120 - elapsed)}`
                : "No 2:00 re-forecast this session (page opened after 3:00)"}
            </div>
          )}
          {view.points3 ? (
            <Forecast title="3:00 re-forecast" f={view.points3} open={open} actuals={view.pointActuals} />
          ) : (
            <div className="note">
              {elapsed < 180
                ? `3:00 re-forecast of the 4:00 and 5:00 levels in ${mmss(180 - elapsed)}`
                : "No 3:00 re-forecast this session (page opened after 4:00)"}
            </div>
          )}
        </>
      )}
    </div>
  );
}
