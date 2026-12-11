"use client";
import { useEffect, useState } from "react";
import type { Book, FeedStatus, MarketInfo } from "@/lib/types";

export interface PolymarketState {
  market: MarketInfo | null;
  book: Book | null;
  nextUpMid: number | null | undefined; // undefined = not looked up yet
  status: FeedStatus;
  note: string;
}

const BOOK_POLL_MS = 2000;
const RETRY_MS = 5000;

/** Looks up the Polymarket market for a session start and polls its order books. */
export function usePolymarket(sessionStart: number): PolymarketState {
  const [state, setState] = useState<PolymarketState>({
    market: null,
    book: null,
    nextUpMid: undefined,
    status: "wait",
    note: "Looking up the market…",
  });

  useEffect(() => {
    let alive = true;
    let bookTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setState({ market: null, book: null, nextUpMid: undefined, status: "wait", note: "Looking up the market…" });

    async function getMarket(start: number): Promise<MarketInfo | null> {
      const r = await fetch(`/api/polymarket/market?start=${start}`);
      if (!r.ok) throw new Error(`market ${r.status}`);
      return (await r.json()) as MarketInfo | null;
    }

    async function pollBook(m: MarketInfo) {
      if (!m.upId || !m.downId) return;
      try {
        const r = await fetch(`/api/polymarket/book?up=${m.upId}&down=${m.downId}`);
        if (!r.ok) throw new Error(`book ${r.status}`);
        const book = (await r.json()) as Book;
        if (alive) setState((s) => ({ ...s, book, status: "ok" }));
      } catch {
        if (alive) setState((s) => ({ ...s, status: "bad" }));
      }
    }

    async function loadNext() {
      try {
        const n = await getMarket(sessionStart + 300);
        if (!n || !n.upId || !n.downId) {
          if (alive) setState((s) => ({ ...s, nextUpMid: null }));
          return;
        }
        const r = await fetch(`/api/polymarket/book?up=${n.upId}&down=${n.downId}`);
        const b = r.ok ? ((await r.json()) as Book) : null;
        if (alive) setState((s) => ({ ...s, nextUpMid: b?.up.mid ?? null }));
      } catch {
        if (alive) setState((s) => ({ ...s, nextUpMid: null }));
      }
    }

    async function load() {
      try {
        const m = await getMarket(sessionStart);
        if (!alive) return;
        if (!m) {
          setState((s) => ({
            ...s,
            note: `No Polymarket market found for this window yet (btc-updown-5m-${sessionStart}). Retrying.`,
          }));
          retryTimer = setTimeout(load, RETRY_MS);
          return;
        }
        setState((s) => ({
          ...s,
          market: m,
          status: "ok",
          note: `${m.title} · liquidity $${Math.round(m.liquidity).toLocaleString()}`,
        }));
        pollBook(m);
        bookTimer = setInterval(() => pollBook(m), BOOK_POLL_MS);
        loadNext();
      } catch (e) {
        if (!alive) return;
        setState((s) => ({ ...s, status: "bad", note: `Polymarket request failed: ${(e as Error).message}` }));
        retryTimer = setTimeout(load, RETRY_MS);
      }
    }

    load();
    return () => {
      alive = false;
      if (bookTimer) clearInterval(bookTimer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [sessionStart]);

  return state;
}
