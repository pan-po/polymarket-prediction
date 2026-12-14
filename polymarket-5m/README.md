# BTC 5-Minute Caller

Prediction dashboard for Polymarket's "Bitcoin Up or Down" 5-minute markets. It is a decision aid, not a bot: it never places orders.

## Run

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm test       # model unit tests
pnpm typecheck
pnpm build && pnpm start
```

The dev server needs internet access to Coinbase and Polymarket. The browser also opens a direct WebSocket to Coinbase for live ticks.

## What it shows

- 1-minute BTC-USD candles (Coinbase spot) with the session's "price to beat", session start/end bars, and a ±1σ cone projected to the close.
- Likely outcome from the model, P(Up) / P(Down), and whether either Polymarket side is priced below fair value.
- Live Polymarket Up/Down bid, ask, and mid for the current session, plus the next session's Up price once it trades.
- A locked session-start call with its reasons and a trade/skip rule (not a coin flip, and an edge of at least 4¢ after the fee), point forecasts at the start and re-forecasts at 1:00, 2:00 and 3:00, and live odds that update every second.
- A track record recorded by the server for every session, browser open or not: the locked call, the Polymarket asks at that moment, the four point forecasts with the real 3:00, 4:00 and close prices, the Coinbase proxy result, and the official result once the market resolves. Accuracy and simulated profit are broken down by confidence tier, and the whole log downloads as CSV.

## Track record

The Next.js server runs a tracker (`src/lib/tracker.ts`, started from `src/instrumentation.ts`) as long as `pnpm dev` or `pnpm start` is running. Per session it records:

- 3 seconds after the start: the locked call, plus the bid/ask then. The call is retried until the candle that closes at the start has arrived, so it is never made from stale data.
- At 0:03, 1:00, 2:00 and 3:00: a point forecast of the 3:00, 4:00 and 5:00 levels, from the tracker's own Coinbase trade feed (a forecast more than 25 seconds late is not recorded). At 3:00 and 4:00 it stores the traded price, and after the end the 4:00-5:00 TWAP. The panel compares the four forecasts on sessions that have all of them: accuracy of the 5:00 side, Brier score and dollar miss per level.
- 5 seconds after the end: the Coinbase proxy result; then the official Polymarket result once it resolves (checked every minute for up to 6 hours).

Data lives in `data/track.json` (entries from before the early call was removed keep an unused `pre` field). `GET /api/log` returns entries plus per-tier accuracy and a simulated P&L (buy the called side at the recorded ask, pay the taker fee, win $1 if right); `GET /api/log?format=csv` downloads everything. Set `PM5M_TRACKER=off` to disable the tracker. Treat the first few hundred sessions as the real test of the model: if the strong tier is not clearly above 60% after a few days, the edge is gone.

## How the market resolves

Polymarket resolves each window on Chainlink's 60-second TWAP of BTC/USD at the window close versus the open (ties resolve Up). The slug is `btc-updown-5m-<unix start>` where the start is a multiple of 300.

## Two predictions

**Session call (locked at start).** A logistic model over 37 features computed from the 12 hours of 1-minute candles that are complete when the session starts: last-minute return, candle body and wicks, distance from VWAP and EMAs, RSI, volatility, volume, time of day, and the outcomes of the previous 12 sessions. It is computed once per session and does not change. `src/lib/sessionCall.ts` is a line-for-line port of the research features; `sessionCall.test.ts` checks it against fixtures exported from Python.

**Live odds.** The driftless-Brownian estimate described below, updated four times a second.

### What the research found (`research/`)

120 days of 1-minute Coinbase candles, 34,537 sessions, strict time split (last 30% held out):

| Signal at session start | Out-of-sample accuracy |
|---|---|
| Always Up | 48.2% |
| Follow / fade the last session | 49.6% / 50.4% |
| Follow / fade the last 5-min return | 50.9% / 49.1% |
| Last price vs the open reference (sign only) | 56.6% |
| Logistic model, all features | 56.4% overall, 60.8% on its more confident half, 64.4% on its top 20% |

Previous-session outcomes, streaks, 5 to 60 minute momentum, RSI and time of day carry no usable signal.

Tested 2026-12-11 after a coaching video on 5-minute price action: support/resistance levels (60 and 240 minute swing highs and lows), rejection wicks at a level, level touch counts, and swing structure (higher highs/higher lows). As mechanical rules each scored 48.4% to 48.7% out of sample, below the 48.5% Up base rate. Added to the logistic model they moved overall accuracy by +0.2 points and lowered the top-20% tier by 0.7 points. They stay in `research.py` under `COACH_FEATURES` for reference but are not in the exported model (`--features coach` exports them). Candle wicks carry a little. Almost all of the edge is structural: the open reference is the average of the minute before the start, so when the price finished that minute above its own average, Up starts ahead.

### Against Polymarket's own price (`research/backtest_market.py`)

1,500 recent sessions with official outcomes, model trained before the period:

| Caller | Accuracy |
|---|---|
| Polymarket Up price in the first minute of the session | 58.7% |
| Session-start model | 58.8% |
| Session-start model, top 20% confidence | 67.3% |
| Polymarket Up price in the minute *before* the start | 52.8% (it sits at 0.50 ± 0.01) |

The model is as good as the market's first-minute price, not better, and buying against the market once the session has started loses after fees. The edge is in timing: in the minute before the start the next market still trades near 0.50, while the model already knows the direction 59% of the time. Buying the model's side at that pre-start price (plus 1¢ slippage and the taker fee) averaged +6.4¢ per share, rising to +12.7¢ (65% wins) at 10 points of confidence and +17.8¢ (71% wins) at 12 points. This pre-start "early call" was tried live and removed: over 72 recorded sessions it was right 30 times (41.7%) against 57.5% for the locked call, and it disagreed with the locked call in 25 of them. It was made from a still-forming last candle, which the model was never trained on. Caveats of the research number: 5 days of data, and pre-start order books can be thin.

Taker fee on these markets is `0.05 × price × (1 − price)` per share (makers pay nothing); the app subtracts it from every edge it shows.

Reproduce: `cd research && python -m venv .venv && .venv/Scripts/pip install pandas scikit-learn lightgbm`, then `python download_candles.py 120`, `python download_outcomes.py 21`, `.venv/Scripts/python research.py --export ../src/lib/sessionModel.json`, and `.venv/Scripts/python backtest_market.py` to compare the model with Polymarket's own price at the session start.

## How the live odds work

`src/lib/model.ts`:

1. Open reference: tick-level 60-second TWAP before the window start (falls back to the previous 1-minute candle when the page was opened mid-session, shown with a tilde).
2. Volatility: EWMA of 1-minute log returns over the last two hours, converted to a per-second figure.
3. P(Up) = Φ(distance from open ÷ σ·√effective seconds left). Because the close is itself a 60-second TWAP, the final minute's variance is reduced.
4. Value: compare P(Up) and P(Down) with the best asks. "Buy" only appears when a side is at least 5¢ under fair.

Coinbase spot is a proxy for Chainlink; the two can differ by a few dollars, which matters most when the distance from open is tiny. The probability is clamped to 1–99% for that reason.

## Layout

```
src/app/api/coinbase/*     server routes proxying Coinbase REST
src/app/api/polymarket/*   server routes proxying Gamma (market lookup) and CLOB (order books)
src/lib/model.ts           pure model + verdict (unit tested in model.test.ts)
src/hooks/useCoinbaseFeed  candles, tick backfill, WebSocket ticker
src/hooks/usePolymarket    market lookup and 2-second book polling per session
src/hooks/useSessionLog    localStorage log + official-result confirmation
src/components/*           chart (Lightweight Charts v5) and panels
```
