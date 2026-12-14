// Server-side session tracker. Runs inside the Next.js server (see src/instrumentation.ts)
// and records, for every 5-minute session, the locked call, the Polymarket prices at that
// moment, the point forecasts (start, 1:00, 2:00, 3:00) with what the price then did, and
// the result. Data lives in data/track.json.
import { promises as fs } from "node:fs";
import path from "node:path";
import { calcSigma, openRef, twap } from "./model";
import { dueMark, makeForecast, priceAt } from "./points";
import { hasLastCandle, sessionCall, sessionFeatures, type SessionModel } from "./sessionCall";
import sessionModel from "./sessionModel.json";
import { slugFor } from "./session";
import type { CallRecord, TrackEntry } from "./trackStats";
import { fetchBook, fetchCandles, fetchMarket, fetchTrades } from "./upstream";
import type { Candle, Tick } from "./types";

const MODEL = sessionModel as unknown as SessionModel;
const DATA_DIR = path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "track.json");
const CALL_SECONDS = 3; // locked call this many seconds after the start
const MAX_ENTRIES = 5000;

interface TrackerState {
  entries: TrackEntry[];
  loaded: boolean;
  running: boolean;
  attempts?: Record<string, number>;
  lastResolve?: number;
  ticks?: Tick[];
  ticksAt?: number;
  candles?: Candle[];
  candlesAt?: number;
}

const g = globalThis as unknown as { __pm5mTracker?: TrackerState };

function state(): TrackerState {
  if (!g.__pm5mTracker) g.__pm5mTracker = { entries: [], loaded: false, running: false };
  return g.__pm5mTracker;
}

async function load(): Promise<TrackEntry[]> {
  const s = state();
  if (!s.loaded) {
    try {
      s.entries = JSON.parse(await fs.readFile(FILE, "utf8")) as TrackEntry[];
    } catch {
      s.entries = [];
    }
    s.loaded = true;
  }
  return s.entries;
}

async function save() {
  const s = state();
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + ".tmp";
  await fs.writeFile(tmp, JSON.stringify(s.entries));
  await fs.rename(tmp, FILE);
}

export async function getEntries(): Promise<TrackEntry[]> {
  return [...(await load())].sort((a, b) => b.start - a.start);
}

function entryFor(entries: TrackEntry[], start: number): TrackEntry {
  let e = entries.find((x) => x.start === start);
  if (!e) {
    e = { start, slug: slugFor(start), call: null, proxyResult: null, result: null, resolvedAt: null };
    entries.push(e);
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  }
  return e;
}

async function makeCall(candles: Candle[], start: number): Promise<CallRecord | null> {
  // the candle that closes at the start must be in; otherwise the features would be forward-filled from stale data
  const f = hasLastCandle(candles, start) ? sessionFeatures(candles, start) : null;
  if (!f) return null;
  const { pUp } = sessionCall(f, MODEL);
  const rec: CallRecord = { at: Date.now(), pUp, upBid: null, upAsk: null, downBid: null, downAsk: null };
  try {
    const m = await fetchMarket(start);
    if (m?.upId && m.downId) {
      const [u, d] = await Promise.all([fetchBook(m.upId), fetchBook(m.downId)]);
      Object.assign(rec, { upBid: u.bid, upAsk: u.ask, downBid: d.bid, downAsk: d.ask });
    }
  } catch (e) {
    log(`book lookup failed for ${start}: ${(e as Error).message}`);
  }
  return rec;
}

function log(msg: string) {
  console.log(`[tracker ${new Date().toISOString()}] ${msg}`);
}

const avg = (c: Candle) => (c.open + c.high + c.low + c.close) / 4;

const MAX_ATTEMPTS = 4;
const MAX_LATE = 25; // a forecast made more than this many seconds after its mark is not recorded
const CALL_ATTEMPTS = 15; // the locked call retries until its candle is in, at one try per second

function attempts(key: string): number {
  const s = state();
  s.attempts ??= {};
  return (s.attempts[key] = (s.attempts[key] ?? 0) + 1);
}

/** Own tick buffer from Coinbase's recent trades, polled every 2 s, so the tracker works with no browser open. */
async function refreshTicks(nowMs: number): Promise<Tick[]> {
  const s = state();
  const ticks = (s.ticks ??= []);
  if (nowMs - (s.ticksAt ?? 0) < 2000) return ticks;
  s.ticksAt = nowMs;
  try {
    const lastT = ticks.length ? ticks[ticks.length - 1].t : 0;
    for (const t of await fetchTrades()) if (t.t > lastT) ticks.push(t);
    const cut = nowMs - 15 * 60_000;
    let i = 0;
    while (i < ticks.length && ticks[i].t < cut) i++;
    if (i) ticks.splice(0, i);
  } catch (e) {
    log(`trades fetch failed: ${(e as Error).message}`);
  }
  return ticks;
}

/** Recent 1-minute candles for volatility and the open fallback, refreshed every 20 s. */
async function recentCandles(nowMs: number): Promise<Candle[]> {
  const s = state();
  if (!s.candles || nowMs - (s.candlesAt ?? 0) >= 20_000) {
    s.candlesAt = nowMs;
    try {
      s.candles = await fetchCandles(150);
    } catch (e) {
      log(`candles fetch failed: ${(e as Error).message}`);
    }
  }
  return s.candles ?? [];
}

async function tick() {
  const entries = await load();
  const nowMs = Date.now();
  const nowS = nowMs / 1000;
  const cur = Math.floor(nowS / 300) * 300;
  const next = cur + 300;
  const into = nowS - cur; // seconds into the current session
  const toNext = next - nowS;
  let dirty = false;

  // 1. locked call, from CALL_SECONDS after the start (retried for up to 20 s so the recorded ask is still the opening price)
  if (into >= CALL_SECONDS && into < 20) {
    const e = entryFor(entries, cur);
    if (!e.call && attempts(`call:${cur}`) <= CALL_ATTEMPTS) {
      e.call = await makeCall(await fetchCandles(900), cur);
      if (e.call) {
        log(`start call ${e.slug}: P(Up)=${e.call.pUp.toFixed(3)} upAsk=${e.call.upAsk} downAsk=${e.call.downAsk}`);
        dirty = true;
      }
    }
  }

  // 2. point forecasts for the running session (start, 1:00, 2:00, 3:00) and what the price then did
  const ticks = await refreshTicks(nowMs);
  if (into >= 3 && ticks.length) {
    const e = entryFor(entries, cur);
    const fc = (e.fc ??= { marks: {}, actual: {} });
    const lastPx = ticks[ticks.length - 1].p;
    const candles = await recentCandles(nowMs);
    const open = openRef(candles, ticks, cur);
    for (let m = dueMark(into, fc.marks, !!e.call, MAX_LATE); m != null && open; m = dueMark(into, fc.marks, !!e.call, MAX_LATE)) {
      fc.marks[m] = makeForecast(m, fc.marks, { px: lastPx, open: open.v, sigmaMin: calcSigma(candles), elapsed: into, pUp: e.call?.pUp ?? null });
      log(`forecast ${e.slug} @${m}s: px=${lastPx} open=${open.v.toFixed(2)}${open.approx ? " (approx)" : ""}`);
      dirty = true;
    }
    for (const h of [180, 240] as const) {
      if (into >= h && fc.actual[h] == null) {
        const p = priceAt(ticks, (cur + h) * 1000);
        if (p != null) {
          fc.actual[h] = p;
          dirty = true;
        }
      }
    }
  }
  // the previous session's close reference is the 4:00-5:00 TWAP
  if (into >= 2) {
    const prev = entries.find((x) => x.start === cur - 300);
    if (prev?.fc && prev.fc.actual[300] == null && attempts(`close:${prev.start}`) <= MAX_ATTEMPTS) {
      const v = twap(ticks, (prev.start + 240) * 1000, (prev.start + 300) * 1000);
      if (v != null) {
        prev.fc.actual[300] = v;
        dirty = true;
      }
    }
  }

  // 3. Coinbase proxy result for the session that just ended
  if (into >= 5) {
    const prev = cur - 300;
    const e = entries.find((x) => x.start === prev);
    if (e && !e.proxyResult && attempts(`proxy:${prev}`) <= MAX_ATTEMPTS) {
      const candles = await fetchCandles(30);
      const o = candles.find((c) => c.time === prev - 60);
      const c = candles.find((x) => x.time === prev + 240);
      if (o && c) {
        e.proxyResult = avg(c) >= avg(o) ? "Up" : "Down";
        dirty = true;
      }
    }
  }

  // 4. official results, checked every 30 s for sessions that ended in the last 6 hours
  const s = state();
  if (nowMs - (s.lastResolve ?? 0) >= 30_000) {
    s.lastResolve = nowMs;
    const pending = entries.filter((x) => !x.result && x.start + 300 < nowS && nowS - x.start < 6 * 3600).slice(-6);
    for (const e of pending) {
      try {
        const m = await fetchMarket(e.start);
        if (m?.resolved) {
          e.result = m.resolved;
          e.resolvedAt = nowMs;
          dirty = true;
          log(`resolved ${e.slug}: ${m.resolved}`);
        }
      } catch {
        /* try again in 30 s */
      }
    }
  }

  if (dirty) await save();
}

/** Start the tracker loop once per server process. Safe to call repeatedly. */
export function startTracker() {
  const s = state();
  if (s.running) return;
  s.running = true;
  log("started");
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick();
    } catch (e) {
      log(`tick failed: ${(e as Error).message}`);
    } finally {
      busy = false;
    }
  }, 1000);
}
