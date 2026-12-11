"use client";
import { useEffect, useRef } from "react";

/** Official TradingView advanced chart embed, loaded only when shown. */
export function TradingViewWidget() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wrap = document.createElement("div");
    wrap.className = "tradingview-widget-container";
    wrap.style.height = "100%";
    const inner = document.createElement("div");
    inner.className = "tradingview-widget-container__widget";
    inner.style.height = "100%";
    wrap.appendChild(inner);
    const s = document.createElement("script");
    s.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    s.async = true;
    s.text = JSON.stringify({
      autosize: true,
      symbol: "COINBASE:BTCUSD",
      interval: "1",
      timezone: "Etc/UTC",
      theme: "dark",
      style: "1",
      locale: "en",
      hide_side_toolbar: false,
      allow_symbol_change: false,
      studies: ["STD;EMA", "STD;VWAP"],
      support_host: "https://www.tradingview.com",
    });
    wrap.appendChild(s);
    el.appendChild(wrap);
    return () => {
      el.innerHTML = "";
    };
  }, []);

  return <div className="tv" ref={ref} />;
}
