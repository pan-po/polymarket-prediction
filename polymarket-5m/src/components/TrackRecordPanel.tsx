"use client";
import { useEffect, useState } from "react";
import { pct, utcHM } from "@/lib/format";
import { FORECAST_MARKS, markTitle, type Horizon } from "@/lib/points";
import { closeP, MIN_EDGE, type CallRecord, type MarkStats, type TierStats, type TrackEntry, type TrackSummary } from "@/lib/trackStats";

interface LogResponse {
  summary: TrackSummary;
  entries: TrackEntry[];
}

const callText = (c: CallRecord | null) => (c == null ? "--" : `${c.pUp >= 0.5 ? "Up" : "Down"} ${pct(c.pUp >= 0.5 ? c.pUp : 1 - c.pUp)}`);
const askText = (c: CallRecord | null) => {
  if (!c) return "--";
  const ask = c.pUp >= 0.5 ? c.upAsk : c.downAsk;
  return ask == null ? "--" : ask.toFixed(2);
};
const hitMark = (c: CallRecord | null, y: "Up" | "Down" | null) => {
  if (!c || !y) return "--";
  return (c.pUp >= 0.5 ? "Up" : "Down") === y ? <span className="up">✓</span> : <span className="down">✗</span>;
};

const TIER_LABEL: Record<TierStats["tier"], string> = {
  all: "all",
  edge: `trade rule: not a coin flip and edge ≥ ${MIN_EDGE * 100}¢`,
  strong: "strong",
  moderate: "moderate",
  "coin flip": "coin flip",
};

const markHit = (p: number | null, y: "Up" | "Down" | null) => {
  if (p == null) return "--";
  const side = p >= 0.5 ? "Up" : "Down";
  return (
    <span className={y == null ? "" : side === y ? "up" : "down"} title={`${side} ${pct(p >= 0.5 ? p : 1 - p)} that the close ends ${side === "Up" ? "above" : "below"} the open`}>
      {side} {pct(p >= 0.5 ? p : 1 - p)}
    </span>
  );
};

const dollars = (v: number | undefined) => (v == null ? "--" : `$${v.toFixed(0)}`);

function ForecastTable({ rows, sessions }: { rows: MarkStats[]; sessions: number }) {
  const best = (pick: (r: MarkStats) => number | null | undefined) => {
    const vals = rows.map(pick).filter((v): v is number => v != null);
    return vals.length ? Math.min(...vals) : null;
  };
  const bestBrier = best((r) => r.brier);
  const bestMae = ([180, 240, 300] as Horizon[]).map((h) => best((r) => r.mae[h]));
  return (
    <div style={{ minWidth: 0 }}>
      <h2>Which forecast is more correct? ({sessions} sessions with all four)</h2>
      <div className="tbl">
        <table>
          <thead>
            <tr><th>Forecast</th><th>5:00 side right</th><th>Accuracy</th><th>Brier</th><th>3:00 miss</th><th>4:00 miss</th><th>5:00 miss</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.mark}>
                <td>{markTitle(r.mark)}</td>
                <td className="num">{r.n ? `${r.hits} / ${r.n}` : "--"}</td>
                <td className={`num ${r.accuracy == null ? "" : r.accuracy >= 0.55 ? "up" : r.accuracy < 0.5 ? "down" : ""}`}>{r.accuracy == null ? "--" : pct(r.accuracy)}</td>
                <td className={`num ${r.brier != null && r.brier === bestBrier ? "up" : ""}`}>{r.brier == null ? "--" : r.brier.toFixed(3)}</td>
                {([180, 240, 300] as Horizon[]).map((h, i) => (
                  <td key={h} className={`num ${r.mae[h] != null && r.mae[h] === bestMae[i] ? "up" : ""}`}>{dollars(r.mae[h])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="note">
        Brier is the squared error of the 5:00 probability (0.250 is a coin flip, lower is better). Miss is the average
        distance in dollars between the predicted and the real level; the 3:00 forecast has no 3:00 level to miss. Green is the best in its column.
      </div>
    </div>
  );
}

function StatsTable({ title, rows }: { title: string; rows: TierStats[] }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h2>{title}</h2>
      <div className="tbl">
        <table>
          <thead>
            <tr><th>Confidence</th><th>Sessions</th><th>Correct</th><th>Accuracy</th><th>Sim. trades</th><th>Sim. P&amp;L / share</th><th>Total</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.tier}>
                <td>{TIER_LABEL[r.tier]}</td>
                <td className="num">{r.n}</td>
                <td className="num">{r.hits}</td>
                <td className={`num ${r.accuracy == null ? "" : r.accuracy >= 0.55 ? "up" : r.accuracy < 0.5 ? "down" : ""}`}>{r.accuracy == null ? "--" : pct(r.accuracy)}</td>
                <td className="num">{r.trades}</td>
                <td className={`num ${r.pnlPerTrade == null ? "" : r.pnlPerTrade >= 0 ? "up" : "down"}`}>{r.pnlPerTrade == null ? "--" : `${r.pnlPerTrade >= 0 ? "+" : ""}${(r.pnlPerTrade * 100).toFixed(1)}¢`}</td>
                <td className={`num ${r.pnl >= 0 ? "up" : "down"}`}>{r.trades ? `${r.pnl >= 0 ? "+" : ""}$${r.pnl.toFixed(2)}` : "--"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function TrackRecordPanel() {
  const [data, setData] = useState<LogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    async function refresh() {
      try {
        const r = await fetch("/api/log?limit=150");
        if (!r.ok) throw new Error(`log ${r.status}`);
        const d = (await r.json()) as LogResponse;
        if (alive) {
          setData(d);
          setError(null);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }
    refresh();
    const t = setInterval(refresh, 20_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const s = data?.summary;
  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <h2 style={{ marginBottom: 6 }}>Track record (recorded by the server, every session)</h2>
        <a href="/api/log?format=csv" style={{ fontSize: 12, marginLeft: "auto" }}>Download CSV</a>
      </div>
      <div className="summary">
        {error ? (
          <span>Could not load the log: {error}</span>
        ) : !s ? (
          <span>Loading…</span>
        ) : (
          <>
            <span>Sessions recorded: <b>{s.recorded}</b></span>
            <span>With a result: <b>{s.resolved}</b></span>
            <span>Simulation: buy the called side at the recorded ask, pay the taker fee, win $1 if right. Results use the official Polymarket outcome, or the Coinbase proxy until it resolves.</span>
          </>
        )}
      </div>
      {s && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: 14, marginBottom: 14 }}>
          <StatsTable title="Locked call (seconds after the start)" rows={s.call} />
          <ForecastTable rows={s.forecasts} sessions={s.forecastSessions} />
        </div>
      )}
      <div className="tbl">
        <table>
          <thead>
            <tr>
              <th>Session (UTC)</th><th>Call</th><th>Ask then</th><th>Hit</th>
              {FORECAST_MARKS.map((m) => <th key={m}>{m === 0 ? "Start 5:00" : `${m / 60}:00 → 5:00`}</th>)}
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {(data?.entries ?? []).map((e) => {
              const y = e.result ?? e.proxyResult;
              return (
                <tr key={e.start}>
                  <td>{utcHM(e.start)}–{utcHM(e.start + 300)} <span className="tag">{new Date(e.start * 1000).toISOString().slice(5, 10)}</span></td>
                  <td className="num">{callText(e.call)}</td>
                  <td className="num">{askText(e.call)}</td>
                  <td>{hitMark(e.call, y)}</td>
                  {FORECAST_MARKS.map((m) => <td key={m} className="num">{markHit(closeP(e.fc?.marks[m]), y)}</td>)}
                  <td className={y === "Up" ? "up" : y === "Down" ? "down" : ""}>
                    {y ?? "pending"} {y && <span className="tag">{e.result ? "official" : "proxy"}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {data && data.entries.length === 0 && (
        <div className="note">Nothing recorded yet. The server records the first session a few seconds after you start it; keep `pnpm dev` or `pnpm start` running and this fills in on its own, browser open or not.</div>
      )}
    </div>
  );
}
