"use client";
import { useEffect, useRef, useState } from "react";
import { useCoinbaseFeed } from "@/hooks/useCoinbaseFeed";
import { usePolymarket } from "@/hooks/usePolymarket";
import { predict, verdict } from "@/lib/model";
import { dueMark, makeForecast, type ForecastSet } from "@/lib/points";
import { currentStart, makeSession } from "@/lib/session";
import { hasLastCandle, sessionCall, sessionFeatures, type SessionCall, type SessionModel } from "@/lib/sessionCall";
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
  const pointsRef = useRef<{ start: number; set: ForecastSet }>({ start: 0, set: {} });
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
        const f = hasLastCandle(candles, s.start) ? sessionFeatures(candles, s.start) : null;
        if (f) callRef.current = { start: s.start, call: sessionCall(f, MODEL) };
      }
      const call = callRef.current && callRef.current.start === s.start ? callRef.current.call : null;
      // Point forecasts: at the start, then re-forecasts at 1:00, 2:00 and 3:00. Each is kept for the
      // whole session and never replaced by a later one.
      const pts = pointsRef.current.start === s.start ? pointsRef.current : { start: s.start, set: {} as ForecastSet };
      pointsRef.current = pts;
      const elapsed = nowMs / 1000 - s.start;
      if (pred && lastPx != null) {
        const m = dueMark(elapsed, pts.set, !!call);
        if (m != null) pts.set[m] = makeForecast(m, pts.set, { px: lastPx, open: pred.open, sigmaMin, elapsed, pUp: call?.pUp ?? null });
      }
      setView(buildView({ nowMs, session: s, candles, ticks, lastPx, sigmaMin, pred, call, forecasts: pts.set }));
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
          <SessionCallPanel view={view} book={pm.book} model={MODEL} />
          <PointsPanel view={view} />
          <VerdictPanel view={view} verdict={v} />
          <MarketPanel pm={pm} pUp={view?.pred?.pUp ?? null} sessionStart={view?.session.start ?? null} />
          <NumbersPanel view={view} />
        </div>
      </div>
    </>
  );
}
