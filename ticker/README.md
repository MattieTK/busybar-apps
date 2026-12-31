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
| Crypto | `bitcoin,ethereum,solana` | CoinGecko coin ids, comma-separated (max 8 symbols total) |
| Stocks | `AAPL,NVDA,^GSPC` | Yahoo Finance symbols; indices get short labels (S&P, DOW, NASDQ, FTSE, DAX…) |
| Crypto currency | USD | USD / EUR / GBP / BTC |
| Auto-rotate | 8 s | 0 = off |
| Refresh | 2 min | Backs off on errors |

## Data

- Crypto: CoinGecko `/coins/markets` with `sparkline=true` (keyless, ~4 KB per coin; last 24 h of the 7-day hourly series).
- Stocks: Yahoo Finance v8 chart, `range=1d&interval=15m` (keyless, ~3.7 KB per symbol).

Prices are never truncated: the app drops the `$` or switches to a smaller font when a price is wide.
A small amber dot appears if the last successful refresh is over a minute old.
Verified on a real BUSY Bar (firmware 1.3.1 and 1.6.2).
