"use client";
import { useEffect, useRef, useState } from "react";
import { calcSigma } from "@/lib/model";
import type { Candle, FeedStatus, Tick } from "@/lib/types";

const WS_URL = "wss://ws-feed.exchange.coinbase.com";
const TICK_WINDOW_MS = 20 * 60_000;

export interface CoinbaseFeed {
  candlesRef: React.RefObject<Candle[]>;
  ticksRef: React.RefObject<Tick[]>;
  lastPxRef: React.RefObject<number | null>;
  sigmaRef: React.RefObject<number>;
  status: FeedStatus;
  /** increments whenever the candle array is replaced from REST */
  candleVersion: number;
  error: string | null;
}

function mergeTicks(a: Tick[], b: Tick[]): Tick[] {
  const all = a.concat(b).sort((x, y) => x.t - y.t);
  const cut = Date.now() - TICK_WINDOW_MS;
  const out: Tick[] = [];
  for (const x of all) {
    if (x.t < cut) continue;
    const prev = out[out.length - 1];
    if (prev && prev.t === x.t && prev.p === x.p) continue;
    out.push(x);
  }
  return out;
}

/**
 * Live BTC-USD data: 1-minute candles via the local API route, tick backfill
 * from recent trades, and a direct WebSocket to Coinbase for live ticks.
 * High-frequency data lives in refs; only status changes trigger renders.
 */
export function useCoinbaseFeed(): CoinbaseFeed {
  const candlesRef = useRef<Candle[]>([]);
  const ticksRef = useRef<Tick[]>([]);
  const lastPxRef = useRef<number | null>(null);
  const sigmaRef = useRef<number>(0.0005);
  const [status, setStatus] = useState<FeedStatus>("wait");
  const [candleVersion, setCandleVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let ws: WebSocket | null = null;
    let wsAlive = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    async function loadCandles() {
      const r = await fetch("/api/coinbase/candles");
      if (!r.ok) throw new Error(`candles ${r.status}`);
      const fresh = (await r.json()) as Candle[];
      if (!alive || !fresh.length) return;
      const lastRest = fresh[fresh.length - 1];
      const live = candlesRef.current.filter((c) => c.time > lastRest.time);
      candlesRef.current = fresh.concat(live);
      sigmaRef.current = calcSigma(candlesRef.current);
      if (lastPxRef.current == null) lastPxRef.current = candlesRef.current[candlesRef.current.length - 1].close;
      setCandleVersion((v) => v + 1);
    }

    async function loadTrades() {
      const r = await fetch("/api/coinbase/trades");
      if (!r.ok) return;
      const rows = (await r.json()) as Tick[];
      if (!alive) return;
      ticksRef.current = mergeTicks(ticksRef.current, rows);
    }

    function onTick(p: number, t: number, size = 0) {
      lastPxRef.current = p;
      const ticks = ticksRef.current;
      ticks.push({ t, p });
      if (ticks.length > 20000) ticksRef.current = ticks.slice(-15000);
      const m = Math.floor(t / 60000) * 60;
      const candles = candlesRef.current;
      const last = candles[candles.length - 1];
      if (last && last.time === m) {
        last.high = Math.max(last.high, p);
        last.low = Math.min(last.low, p);
        last.close = p;
        last.volume += size;
      } else if (!last || m > last.time) {
        candles.push({ time: m, open: p, high: p, low: p, close: p, volume: size });
        sigmaRef.current = calcSigma(candles);
      }
    }

    function connect() {
      if (!alive) return;
      try {
        ws = new WebSocket(WS_URL);
      } catch {
        reconnectTimer = setTimeout(connect, 3000);
        return;
      }
      ws.onopen = () => ws?.send(JSON.stringify({ type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] }));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string);
        if (m.type === "ticker" && m.price) {
          if (!wsAlive) setStatus("ok");
          wsAlive = true;
          onTick(+m.price, Date.parse(m.time) || Date.now(), Number(m.last_size) || 0);
        }
      };
      ws.onclose = () => {
        wsAlive = false;
        if (!alive) return;
        setStatus("bad");
        reconnectTimer = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws?.close();
    }

    (async () => {
      try {
        await loadCandles();
        setStatus("ok");
      } catch (e) {
        setError(`Coinbase candles failed: ${(e as Error).message}. Check the dev server's internet access.`);
        setStatus("bad");
      }
      try {
        await loadTrades();
      } catch {
        /* backfill is optional */
      }
      connect();
    })();

    const candleTimer = setInterval(() => loadCandles().catch(() => {}), 60_000);
    const tradeTimer = setInterval(() => loadTrades().catch(() => {}), 30_000);
    const healthTimer = setInterval(() => {
      if (!wsAlive) setStatus((s) => (s === "ok" ? "wait" : s));
    }, 5000);

    return () => {
      alive = false;
      clearInterval(candleTimer);
      clearInterval(tradeTimer);
      clearInterval(healthTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  return { candlesRef, ticksRef, lastPxRef, sigmaRef, status, candleVersion, error };
}
