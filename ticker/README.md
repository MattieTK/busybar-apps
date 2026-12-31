# Ticker

Live crypto and stock prices over a full-screen graph of the last 24 hours, rotating through your watchlist.

![btc](design/screenshots/device-btc.png)
![sp500](design/screenshots/device-sp500.png)

## Controls

| Control | Action |
|---|---|
| Encoder | Previous / next symbol (restarts the rotation timer) |
| OK | Pause / resume auto-rotation |
| Start | Refresh now |
| Back | Quit |

## Settings

Text fields are edited in the bar's web page (`http://<bar-ip>` > **Apps**). Changes apply within a few seconds.

| Setting | Default | |
|---|---|---|
| Crypto | `bitcoin,ethereum,solana` | CoinGecko coin ids, comma-separated (at most 8) |
| Stocks | `AAPL,NVDA,^GSPC` | Yahoo Finance symbols (at most 8); indices get short labels (S&P, DOW, NASDQ, FTSE, DAX…) |
| Crypto currency | USD | USD / EUR / GBP / BTC |
| Auto-rotate | 8 s | 0 = off |
| Refresh | 2 min | Backs off on errors |

## Data

- Crypto: CoinGecko `/coins/markets` with `sparkline=true` (keyless, ~4 KB per coin; last 24 h of the 7-day hourly series).
- Stocks: Yahoo Finance v8 chart, `range=1d&interval=15m` (keyless, ~3.7 KB per symbol), on `query1`, then `query2`.
- When neither answers: CNBC's public quote (keyless, ~1.7 KB), price and day's change only. The graph keeps the day's line
  so far, or stays plain. It covers US shares, 12 large indices and shares in London, Frankfurt, Paris, Amsterdam, Milan,
  Zurich, Toronto, Madrid, Sydney, Tokyo and Hong Kong. Other symbols (such as `BTC-USD`) keep their last price instead.
  The source that answered is asked first for the next 10 minutes.

The share prices are unofficial sources that can be limited or change without notice. Not investment advice.

Prices are never truncated: the app drops the `$` or switches to a smaller font when a price is wide.
An amber mark after the symbol means its price is old: refreshing fails, or this symbol got no answer.
Verified on a real BUSY Bar (firmware 1.3.1 and 1.6.2).

## Development

```sh
npm run typecheck && npm test && npm run build
node test/backup.test.mjs --live   # also compares real prices at Yahoo and CNBC
cd .. && MOCK=yahoo node emulator/emu.mjs ticker --mock ticker/test/mock-down.mjs --script "wait:6000,ascii,back"
```

`MOCK` picks what fails: `first`, `yahoo`, `later`, `part`, `limit`, `unknown` or `all`.
