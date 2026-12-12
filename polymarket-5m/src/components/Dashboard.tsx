"use client";
import { useEffect, useRef, useState } from "react";
import { useCoinbaseFeed } from "@/hooks/useCoinbaseFeed";
import { usePolymarket } from "@/hooks/usePolymarket";
import { predict, verdict } from "@/lib/model";
import { pointForecast, type PointForecast } from "@/lib/points";
import { currentStart, makeSession } from "@/lib/session";
import { sessionCall, sessionFeatures, type SessionCall, type SessionModel } from "@/lib/sessionCall";
import sessionModel from "@/lib/sessionModel.json";
import type { Session } from "@/lib/types";
import { buildView, type View } from "@/lib/view";
import { MarketPanel } from "./MarketPanel";
import { NumbersPanel } from "./NumbersPanel";
import { PointsPanel } from "./PointsPanel";
import { PriceChart } from "./PriceChart";
import { SessionCallPanel } from "./SessionCallPanel";
import { SessionPanel } from "./SessionPanel";
import { StatusPills } from "./StatusPills";
import { TrackRecordPanel } from "./TrackRecordPanel";
import { VerdictPanel } from "./VerdictPanel";

const MODEL = sessionModel as unknown as SessionModel;

export function Dashboard() {
  const feed = useCoinbaseFeed();
  const { candlesRef, ticksRef, lastPxRef, sigmaRef } = feed;
  const [session, setSession] = useState<Session>(() => makeSession(currentStart()));
  const sessionRef = useRef(session);
  const pm = usePolymarket(session.start);
  const callRef = useRef<{ start: number; call: SessionCall } | null>(null);
  const pointsRef = useRef<{ start: number; atStart: PointForecast | null; at2: PointForecast | null; at3: PointForecast | null }>({ start: 0, atStart: null, at2: null, at3: null });
  const [view, setView] = useState<View | null>(null);

  useEffect(() => {
    function frame() {
      const nowMs = Date.now();
      let s = sessionRef.current;
      if (nowMs / 1000 >= s.end) {
        s = makeSession(currentStart(nowMs));
        sessionRef.current = s;
        setSession(s);
      }
      const candles = candlesRef.current;
      const ticks = ticksRef.current;
      const lastPx = lastPxRef.current;
      const sigmaMin = sigmaRef.current;
      const pred = predict({ candles, ticks, lastPx, sigmaMin, start: s.start, end: s.end, nowMs });
      const R = Math.max(0, s.end - nowMs / 1000);
      // The session-start call only uses candles complete at the start, so it is computed once per session.
      if ((!callRef.current || callRef.current.start !== s.start) && nowMs >= s.start * 1000 + 2000) {
        const f = sessionFeatures(candles, s.start);
        if (f) callRef.current = { start: s.start, call: sessionCall(f, MODEL) };
      }
      const call = callRef.current && callRef.current.start === s.start ? callRef.current.call : null;
      // Early call for the next session from the still-forming last candle (the actionable moment:
      // the next market still trades near 0.50 until the start).
      let nextCall: SessionCall | null = null;
      if (R <= 15) {
        const f = sessionFeatures(candles, s.end);
        if (f) {
          nextCall = sessionCall(f, MODEL);
        }
      }
      // Point forecasts: once near the start (3:00, 4:00, 5:00 levels), once more at 3:00 (4:00, 5:00).
      // Both are kept for the whole session; the second never replaces the first.
      const pts = pointsRef.current.start === s.start ? pointsRef.current : { start: s.start, atStart: null, at2: null, at3: null };
      pointsRef.current = pts;
      const elapsed = nowMs / 1000 - s.start;
      if (pred && lastPx != null) {
        // wait a few seconds for the session call; without it after 10 s, forecast with no drift
        if (!pts.atStart && elapsed >= 3 && elapsed < 180 && (call || elapsed >= 10)) {
          pts.atStart = pointForecast({ px: lastPx, open: pred.open, sigmaMin, elapsed, pUp: call?.pUp ?? null });
        }
        if (!pts.at2 && elapsed >= 120 && elapsed < 180) {
          pts.at2 = pointForecast({ px: lastPx, open: pred.open, sigmaMin, elapsed, driftPerSec: pts.atStart?.driftPerSec ?? 0 });
        }
        if (!pts.at3 && elapsed >= 180 && elapsed < 240) {
          pts.at3 = pointForecast({ px: lastPx, open: pred.open, sigmaMin, elapsed, driftPerSec: pts.atStart?.driftPerSec ?? 0 });
        }
      }
      setView(buildView({ nowMs, session: s, candles, ticks, lastPx, sigmaMin, pred, call, nextCall, points: pts.atStart, points2: pts.at2, points3: pts.at3 }));
    }

    frame();
    const id = setInterval(frame, 250);
    return () => clearInterval(id);
  }, [candlesRef, ticksRef, lastPxRef, sigmaRef]);

  const v = view?.pred ? verdict(view.pred.pUp, pm.book) : null;

  return (
    <>
      <header>
        <div>
          <h1>BTC 5-Minute Caller</h1>
          <div className="sub">
            Polymarket &ldquo;Bitcoin Up or Down&rdquo; 5-minute sessions. Up/Down probability model, price cone, live
            market prices.
          </div>
        </div>
        <StatusPills coinbase={feed.status} polymarket={pm.status} nowMs={view?.nowMs ?? null} />
      </header>
      {feed.error && <div className="errbox">{feed.error}</div>}

      <div className="grid">
        <div className="stack">
          <PriceChart candlesRef={candlesRef} candleVersion={feed.candleVersion} view={view} />
          <TrackRecordPanel />
        </div>
        <div className="stack">
          <SessionPanel view={view} />
          <SessionCallPanel view={view} book={pm.book} model={MODEL} nextUpMid={pm.nextUpMid ?? null} />
          <PointsPanel view={view} />
          <VerdictPanel view={view} verdict={v} />
          <MarketPanel pm={pm} pUp={view?.pred?.pUp ?? null} sessionStart={view?.session.start ?? null} />
          <NumbersPanel view={view} />
        </div>
      </div>
    </>
  );
}
