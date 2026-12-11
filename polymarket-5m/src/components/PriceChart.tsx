"use client";
import { useEffect, useRef, useState } from "react";
import type { IChartApi, IPriceLine, ISeriesApi, UTCTimestamp } from "lightweight-charts";
import { fmtUsd, signed } from "@/lib/format";
import type { Candle } from "@/lib/types";
import type { View } from "@/lib/view";
import { TradingViewWidget } from "./TradingViewWidget";

interface Props {
  candlesRef: React.RefObject<Candle[]>;
  candleVersion: number;
  view: View | null;
}

interface ChartHandles {
  chart: IChartApi;
  candles: ISeriesApi<"Candlestick">;
  vlines: ISeriesApi<"Histogram">;
  mean: ISeriesApi<"Line">;
  hi: ISeriesApi<"Line">;
  lo: ISeriesApi<"Line">;
  LineStyle: typeof import("lightweight-charts").LineStyle;
  openLine: IPriceLine | null;
  framed: boolean;
}

const ts = (s: number) => s as UTCTimestamp;

export function PriceChart({ candlesRef, candleVersion, view }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<ChartHandles | null>(null);
  const [ready, setReady] = useState(0);
  const [showTv, setShowTv] = useState(false);

  // Create the chart once, on the client.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let disposed = false;
    let ro: ResizeObserver | null = null;
    (async () => {
      const LW = await import("lightweight-charts");
      if (disposed) return;
      const chart = LW.createChart(el, {
        layout: { background: { type: LW.ColorType.Solid, color: "#0f151d" }, textColor: "#8696ab", fontFamily: "JetBrains Mono, monospace" },
        grid: { vertLines: { color: "#1a2330" }, horzLines: { color: "#1a2330" } },
        rightPriceScale: { borderColor: "#243043" },
        timeScale: { borderColor: "#243043", timeVisible: true, secondsVisible: false, rightOffset: 7 },
        crosshair: { mode: LW.CrosshairMode.Normal },
        localization: { priceFormatter: (p: number) => p.toFixed(0) },
      });
      const vlines = chart.addSeries(LW.HistogramSeries, {
        priceScaleId: "vl",
        priceFormat: { type: "volume" },
        lastValueVisible: false,
        priceLineVisible: false,
      });
      vlines.priceScale().applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
      const candles = chart.addSeries(LW.CandlestickSeries, {
        upColor: "#19c37d",
        downColor: "#f0564d",
        borderVisible: false,
        wickUpColor: "#19c37d",
        wickDownColor: "#f0564d",
      });
      const lineOpts = { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false };
      const mean = chart.addSeries(LW.LineSeries, { color: "#5aa9ff", lineWidth: 2, ...lineOpts });
      const band = { color: "rgba(90,169,255,.55)", lineWidth: 1 as const, lineStyle: LW.LineStyle.Dashed, ...lineOpts };
      const hi = chart.addSeries(LW.LineSeries, band);
      const lo = chart.addSeries(LW.LineSeries, band);
      handlesRef.current = { chart, candles, vlines, mean, hi, lo, LineStyle: LW.LineStyle, openLine: null, framed: false };
      ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
      ro.observe(el);
      setReady((r) => r + 1);
    })();
    return () => {
      disposed = true;
      ro?.disconnect();
      handlesRef.current?.chart.remove();
      handlesRef.current = null;
    };
  }, []);

  // Full reload whenever the REST candle set is replaced.
  useEffect(() => {
    const h = handlesRef.current;
    const data = candlesRef.current;
    if (!h || !data.length) return;
    h.candles.setData(data.map((c) => ({ ...c, time: ts(c.time) })));
    if (!h.framed) {
      h.chart.timeScale().setVisibleLogicalRange({ from: data.length - 32, to: data.length + 7 });
      h.framed = true;
    }
  }, [candlesRef, candleVersion, ready]);

  // Per-frame: live candle, open line, session bars, prediction cone.
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || !view) return;
    const data = candlesRef.current;
    const last = data[data.length - 1];
    if (last) h.candles.update({ ...last, time: ts(last.time) });
    const { session, pred, lastPx, nowMs, R } = view;
    if (!pred || lastPx == null) return;

    if (h.openLine) h.candles.removePriceLine(h.openLine);
    h.openLine = h.candles.createPriceLine({
      price: pred.open,
      color: "#f5b53f",
      lineWidth: 1,
      lineStyle: h.LineStyle.Dashed,
      axisLabelVisible: true,
      title: "open",
    });
    const barColor = "rgba(134,150,171,.22)";
    h.vlines.setData([
      { time: ts(session.start), value: 1, color: barColor },
      { time: ts(session.end), value: 1, color: barColor },
    ]);
    const nowS = nowMs / 1000;
    const curMin = Math.floor(nowS / 60) * 60;
    const pts: { time: number; v: number; s: number }[] = [{ time: curMin, v: lastPx, s: 0 }];
    for (let t = curMin + 60; t <= session.end; t += 60) {
      pts.push({ time: t, v: lastPx, s: pred.sigSec * Math.sqrt(Math.max(t - nowS, 0)) * lastPx });
    }
    if (pts[pts.length - 1].time < session.end) {
      pts.push({ time: session.end, v: lastPx, s: pred.sigSec * Math.sqrt(R) * lastPx });
    }
    h.mean.setData(pts.map((p) => ({ time: ts(p.time), value: p.v })));
    h.hi.setData(pts.map((p) => ({ time: ts(p.time), value: p.v + p.s })));
    h.lo.setData(pts.map((p) => ({ time: ts(p.time), value: p.v - p.s })));
  }, [candlesRef, view]);

  const d = view?.pred && view.lastPx != null ? view.lastPx - view.pred.open : null;

  return (
    <div className="panel">
      <div className="chart-head">
        <span className="px num">{view?.lastPx != null ? `$${fmtUsd(view.lastPx)}` : "--"}</span>
        <span className={`chg num ${d == null ? "" : d >= 0 ? "up" : "down"}`}>
          {d == null || !view?.pred ? "--" : `${signed(d)} (${signed((d / view.pred.open) * 100, 3)}%) vs open`}
        </span>
        <span className="note" style={{ margin: 0 }}>BTC-USD Coinbase spot, 1-minute candles</span>
        <button id="tvBtn" style={{ marginLeft: "auto" }} onClick={() => setShowTv((s) => !s)}>
          {showTv ? "Hide TradingView chart" : "Show TradingView chart"}
        </button>
      </div>
      <div className="chart" ref={containerRef} />
      <div className="legend">
        <span><b style={{ borderColor: "var(--warn)" }} />Price to beat (session open TWAP)</span>
        <span><b style={{ borderColor: "var(--accent)" }} />Expected path</span>
        <span><b style={{ borderColor: "#5aa9ff80", borderTopStyle: "dashed" }} />±1σ cone to close</span>
        <span><b style={{ borderColor: "#8696ab80" }} />Session start / end</span>
      </div>
      {showTv && <TradingViewWidget />}
    </div>
  );
}
