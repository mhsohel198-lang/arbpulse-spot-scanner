# ArbPulse — 24/7 Best Spot Arbitrage Scanner (v2)

Clean-slate, institutional-grade spot arbitrage scanner built with **Node.js 22 + TypeScript + Express + WebSocket + `ccxt`/`ccxt.pro` + React 18 + Tailwind CSS**.

Runs seamlessly on both **Google AI Studio** (`0.0.0.0:3000`) and any **24/7 Linux VPS** (`docker compose up -d --build`).

## Highlights
- **23 Auto-Verified Phase 1 Exchanges (Zero API Keys):** KuCoin, Bitget, Gate.io, HTX, Coinbase Exchange, Bitfinex, Bitstamp, WOO X, WhiteBIT, Poloniex (v2), XT.com, Bitrue, DigiFinex, HitBTC, BeQuant, HollaEx, Bitvavo, CEX.IO, CoinEx, BitMart, AscendEX, CoinCatch, EXMO.
- **14 Phase 2 API-Key Exchanges Isolated & Locked:** Binance, Bybit, OKX, MEXC, BingX, Bithumb, Upbit, Indodax, Toobit, BloFin, WEEX, Aster, Kraken, Phemex (ready to unlock on request).
- **Best Arbitrage Engine (0–100 Score, Grade `S / A / B / C`):** 6-pillar institutional scoring across L2/L3 executable profit, Open Wallets & contract-verified multi-chain paths, transfer speed, anti-spoof lifetime stability, book freshness, and outlier/collision protection — plus **Top 3 Best Picks** strip & one-click **`Best Only (S/A)`** / **`$50+ Target ✓`** / **`$100+ Target ✓`** filters.
- **L1 / L2 / L3 Order Book Liquidity Simulator:** Real order-book walking for Buy-side Liquidity, Sell-side Liquidity, Available Executable Quantity (USDT), dedicated sortable **Exec Profit** column, and **$50 / $100 Profit Target** feasibility.
- **Zero-Noise Filtering:** Auto-excludes non-transferable leveraged ETF tokens (`3L/3S/5L/5S`), handles `1000x / 100x / 1M` ticker prefixes across all exchanges, and displays live Buy/Sell price `▲/▼` ticks + live opportunity **Lifetime** counters.
- **Three Drawers:** **Spot Scanner**, **Scan Analytics (24h / Hourly / Running Hour / Exchange × Hour Heatmap)**, and **Scanner Health (Latency / WS / API / `ccxt.pro` / Errors)**.

## Quick Start
```bash
# Local / Google AI Studio
npm install
npm run dev

# 24/7 Production VPS (Docker)
docker compose up -d --build
```
