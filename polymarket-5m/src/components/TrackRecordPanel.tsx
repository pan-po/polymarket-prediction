"use client";
import { useEffect, useState } from "react";
import { pct, utcHM } from "@/lib/format";
import type { CallRecord, TierStats, TrackEntry, TrackSummary } from "@/lib/trackStats";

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
                <td>{r.tier}</td>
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
          <StatsTable title="Early call (seconds before the start)" rows={s.pre} />
          <StatsTable title="Locked call (seconds after the start)" rows={s.call} />
        </div>
      )}
      <div className="tbl">
        <table>
          <thead>
            <tr>
              <th>Session (UTC)</th><th>Early call</th><th>Ask then</th><th>Hit</th><th>Start call</th><th>Ask then</th><th>Hit</th><th>Result</th>
            </tr>
          </thead>
          <tbody>
            {(data?.entries ?? []).map((e) => {
              const y = e.result ?? e.proxyResult;
              return (
                <tr key={e.start}>
                  <td>{utcHM(e.start)}–{utcHM(e.start + 300)} <span className="tag">{new Date(e.start * 1000).toISOString().slice(5, 10)}</span></td>
                  <td className="num">{callText(e.pre)}</td>
                  <td className="num">{askText(e.pre)}</td>
                  <td>{hitMark(e.pre, y)}</td>
                  <td className="num">{callText(e.call)}</td>
                  <td className="num">{askText(e.call)}</td>
                  <td>{hitMark(e.call, y)}</td>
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
