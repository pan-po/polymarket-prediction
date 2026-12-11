// Server-side helpers that talk to Coinbase and Polymarket. Used by the API routes.
import type { Candle, MarketInfo, Tick, BookSide } from "./types";

const CB = "https://api.exchange.coinbase.com";
const GAMMA = "https://gamma-api.polymarket.com";
const CLOB = "https://clob.polymarket.com";

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store", headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return (await r.json()) as T;
}

/** Last `minutes` 1-minute candles (Coinbase caps a request at 300, so this pages backwards). */
export async function fetchCandles(minutes = 900): Promise<Candle[]> {
  const end = Math.floor(Date.now() / 60_000) * 60_000 + 60_000;
  const pages: Promise<number[][]>[] = [];
  for (let off = 0; off < minutes; off += 300) {
    const pageEnd = new Date(end - off * 60_000).toISOString();
    const pageStart = new Date(end - Math.min(off + 300, minutes) * 60_000).toISOString();
    pages.push(getJson<number[][]>(`${CB}/products/BTC-USD/candles?granularity=60&start=${pageStart}&end=${pageEnd}`));
  }
  const byTime = new Map<number, Candle>();
  for (const rows of await Promise.all(pages)) {
    for (const [t, l, h, o, c, v] of rows) byTime.set(t, { time: t, open: o, high: h, low: l, close: c, volume: v ?? 0 });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export async function fetchTrades(): Promise<Tick[]> {
  const rows = await getJson<{ time: string; price: string }[]>(`${CB}/products/BTC-USD/trades?limit=1000`);
  return rows
    .map((x) => ({ t: Date.parse(x.time), p: +x.price }))
    .filter((x) => x.t && x.p)
    .sort((a, b) => a.t - b.t);
}

interface GammaMarket {
  clobTokenIds?: string;
  outcomes?: string;
  outcomePrices?: string;
  liquidity?: string | number;
  closed?: boolean;
}
interface GammaEvent {
  title: string;
  slug: string;
  markets: GammaMarket[];
}

export async function fetchMarket(start: number): Promise<MarketInfo | null> {
  const arr = await getJson<GammaEvent[]>(`${GAMMA}/events?slug=btc-updown-5m-${start}`);
  if (!arr.length) return null;
  const ev = arr[0];
  const m = ev.markets[0];
  const ids: string[] = JSON.parse(m.clobTokenIds || "[]");
  const outs: string[] = JSON.parse(m.outcomes || "[]");
  const ui = Math.max(0, outs.indexOf("Up"));
  let resolved: MarketInfo["resolved"] = null;
  if (m.closed && m.outcomePrices) {
    const op: string[] = JSON.parse(m.outcomePrices);
    if (+op[ui] === 1) resolved = "Up";
    else if (+op[ui] === 0) resolved = "Down";
  }
  return {
    title: ev.title,
    slug: ev.slug,
    upId: ids[ui] ?? null,
    downId: ids[1 - ui] ?? null,
    liquidity: Number(m.liquidity) || 0,
    closed: !!m.closed,
    resolved,
  };
}

interface ClobBook {
  bids?: { price: string }[];
  asks?: { price: string }[];
}

export async function fetchBook(tokenId: string): Promise<BookSide> {
  const b = await getJson<ClobBook>(`${CLOB}/book?token_id=${encodeURIComponent(tokenId)}`);
  const bid = b.bids?.length ? Math.max(...b.bids.map((x) => +x.price)) : null;
  const ask = b.asks?.length ? Math.min(...b.asks.map((x) => +x.price)) : null;
  const mid = bid != null && ask != null ? (bid + ask) / 2 : bid != null ? bid : ask;
  return { bid, ask, mid };
}
