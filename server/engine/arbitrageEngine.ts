/**
 * Spot Arbitrage Computation Engine.
 * Handles buy x sell exchange matrix filtering, spread & fee math,
 * outlier/collision detection, wallet/chain verification, depth tiers, and anti-spoof scoring.
 */
import {
  ArbitrageOpportunity,
  ChainPathInfo,
  CoinWalletStatus,
  CompletedOpportunityRecord,
  ScannerConfig,
  ScanStats,
  TickerData,
} from '../core/models';
import { formatTradeUrl, PUBLIC_EXCHANGES } from '../exchanges/registry';
import { TickerSource } from '../exchanges/connectorManager';
import {
  OrderBookDepthCache,
  OrderBookLevel,
  simulateOrderBookArbitrage,
} from './orderBookDepth';
import { scoreBestArbitrage } from './bestScore';

const ANTI_SPOOF_ORDER: Record<string, number> = {
  off: 0,
  L1: 1,
  'L2+': 2,
  'L3+': 3,
  L4: 4,
};

const FAST_CHAINS = new Set([
  'SOL',
  'TON',
  'TRC20',
  'BEP20',
  'ARBITRUM',
  'BASE',
  'OPTIMISM',
  'XRP',
  'SUI',
  'ALGO',
  'XLM',
  'NEAR',
  'APT',
  'SEI',
]);

/** Typical exchange-to-exchange deposit confirmation ETA in minutes */
const CHAIN_ETA_MIN: Record<string, number> = {
  SOL: 1,
  SUI: 1,
  XRP: 1,
  XLM: 1,
  ALGO: 1,
  NEAR: 1,
  APT: 1,
  SEI: 1,
  HBAR: 1,
  EOS: 1,
  TON: 1.5,
  TRC20: 2,
  TRX: 2,
  ARBITRUM: 2,
  ARB: 2,
  BASE: 2,
  OPTIMISM: 2,
  OP: 2,
  AVAX: 2,
  AVAXC: 2,
  BEP20: 2.5,
  BSC: 2.5,
  POLYGON: 3,
  MATIC: 3,
  FTM: 2,
  LINEA: 3,
  SCROLL: 3,
  ZKSYNC: 3,
  MANTLE: 3,
  CELO: 2,
  DOT: 4,
  ATOM: 3,
  ADA: 6,
  DOGE: 6,
  LTC: 8,
  BCH: 10,
  ERC20: 8,
  ETH: 8,
  BTC: 20,
};

export function estimateChainEtaMin(network: string | null): number {
  if (!network) return 6;
  const key = network.toUpperCase();
  return CHAIN_ETA_MIN[key] ?? (FAST_CHAINS.has(key) ? 2 : 5);
}

export function computeSpreadStability(samples: number[]): {
  score: number;
  label: 'Steady' | 'Moderate' | 'Volatile';
} {
  if (samples.length < 2) {
    return { score: 55, label: 'Moderate' };
  }
  const n = samples.length;
  const mean = samples.reduce((acc, v) => acc + v, 0) / n;
  const variance = samples.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);
  const cv = stdDev / Math.max(Math.abs(mean), 0.05);

  const peak = Math.max(...samples);
  const current = samples[n - 1];
  const collapsePenalty = peak > 0 && current < peak * 0.55 ? 25 : 0;
  const sampleConfidenceBonus = Math.min(12, (n - 1) * 2);

  const raw = 90 - cv * 85 - collapsePenalty + sampleConfidenceBonus;
  const score = Math.max(5, Math.min(100, Math.round(raw)));
  const label: 'Steady' | 'Moderate' | 'Volatile' =
    score >= 75 ? 'Steady' : score >= 45 ? 'Moderate' : 'Volatile';
  return { score, label };
}

const LEVERAGED_TOKEN_RE = /(?:[2-5][LS]|BULL|BEAR|3X|5X)$/;

export interface WalletLookup {
  getWallet(exchangeId: string, coin: string): CoinWalletStatus | null;
  getWalletCount?(exchangeId: string): number;
  countPausedWallets(): number;
}

function roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export class ArbitrageEngine {
  private connectors: TickerSource;
  private walletPoller: WalletLookup;
  private depthCache?: OrderBookDepthCache;
  private prevNetPct = new Map<string, number>();
  private prevBuyPrice = new Map<string, number>();
  private prevSellPrice = new Map<string, number>();
  private lastBuyTrend = new Map<string, 'up' | 'down' | 'flat'>();
  private lastSellTrend = new Map<string, 'up' | 'down' | 'flat'>();
  private firstSeenAt = new Map<string, number>();
  private persistenceTicks = new Map<string, number>();
  private spreadHistory = new Map<string, number[]>();
  private activeSnapshots = new Map<string, CompletedOpportunityRecord>();
  public lastCollisionCount = 0;
  public lastScanTs: number = Date.now() / 1000;

  constructor(
    connectors: TickerSource,
    walletPoller: WalletLookup,
    depthCache?: OrderBookDepthCache,
  ) {
    this.connectors = connectors;
    this.walletPoller = walletPoller;
    this.depthCache = depthCache;
  }

  public scan(
    config: ScannerConfig,
    nowSec = Date.now() / 1000,
  ): {
    opportunities: ArbitrageOpportunity[];
    stats: ScanStats;
    vanished: CompletedOpportunityRecord[];
  } {
    const nowMs = Math.floor(nowSec * 1000);
    this.lastScanTs = nowSec;

    const buySet = new Set(config.buy_exchanges);
    const sellSet = new Set(config.sell_exchanges);
    const quotes = new Set(config.quote_currencies.map((q) => q.toUpperCase()));
    const blacklist = new Set(config.blacklisted_pairs);

    const activeUnion = new Set<string>([...buySet, ...sellSet]);
    const bySymbol = new Map<string, TickerData[]>();
    const byBaseQuote = new Map<string, { USDT: TickerData[]; USDC: TickerData[] }>();
    const usdcUsdtMids: number[] = [];
    const STABLE_BASES = new Set(['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDD', 'PYUSD', 'BUSD', 'USD1']);

    for (const exId of activeUnion) {
      const exTickers = this.connectors.tickers[exId];
      if (!exTickers) continue;
      for (const [sym, t] of Object.entries(exTickers)) {
        if (!quotes.has(t.quote) || blacklist.has(sym)) continue;
        // Skip non-transferable leveraged ETF tokens (e.g. GALA3L, BTC3S, NVDA3L, STRK3S)
        if (t.base.length > 3 && LEVERAGED_TOKEN_RE.test(t.base)) continue;
        const ageSec = Math.max(0, Math.floor((nowMs - t.timestamp_ms) / 1000));
        if (ageSec > 120) continue; // Ignore stale >2m tickers

        if (t.base === 'USDC' && t.quote === 'USDT' && t.bid > 0 && t.ask > 0) {
          usdcUsdtMids.push((t.bid + t.ask) / 2);
        }

        let arr = bySymbol.get(sym);
        if (!arr) {
          arr = [];
          bySymbol.set(sym, arr);
        }
        arr.push(t);

        if ((t.quote === 'USDT' || t.quote === 'USDC') && !STABLE_BASES.has(t.base)) {
          let bq = byBaseQuote.get(t.base);
          if (!bq) {
            bq = { USDT: [], USDC: [] };
            byBaseQuote.set(t.base, bq);
          }
          bq[t.quote].push(t);
        }
      }
    }

    const rawUsdcRate = median(usdcUsdtMids);
    const usdcToUsdtRate =
      rawUsdcRate !== null && rawUsdcRate >= 0.95 && rawUsdcRate <= 1.05 ? rawUsdcRate : 1.0;

    interface CandidateGroup {
      sym: string;
      isCrossQuote: boolean;
      fxBuyToUsd: number;
      fxSellToUsd: number;
      medianPx: number | null;
      buyCandidates: TickerData[];
      sellCandidates: TickerData[];
    }

    const groups: CandidateGroup[] = [];

    // 1. Standard same-quote groups (USDT->USDT, USDC->USDC, etc.)
    for (const [sym, tickerList] of bySymbol.entries()) {
      if (tickerList.length < 2) continue;
      const mids = tickerList
        .filter((t) => t.bid > 0 && t.ask > 0)
        .map((t) => (t.bid + t.ask) / 2);
      groups.push({
        sym,
        isCrossQuote: false,
        fxBuyToUsd: 1,
        fxSellToUsd: 1,
        medianPx: mids.length >= 3 ? median(mids) : null,
        buyCandidates: tickerList.filter((t) => buySet.has(t.exchange)),
        sellCandidates: tickerList.filter((t) => sellSet.has(t.exchange)),
      });
    }

    // 2. Cross-quote bridge groups (USDT <-> USDC)
    for (const [base, bq] of byBaseQuote.entries()) {
      if (bq.USDT.length === 0 || bq.USDC.length === 0) continue;
      const allUsdMids = [
        ...bq.USDT.filter((t) => t.bid > 0 && t.ask > 0).map((t) => (t.bid + t.ask) / 2),
        ...bq.USDC.filter((t) => t.bid > 0 && t.ask > 0).map(
          (t) => ((t.bid + t.ask) / 2) * usdcToUsdtRate,
        ),
      ];
      const medUsd = allUsdMids.length >= 3 ? median(allUsdMids) : null;

      const symUsdtToUsdc = `${base}/USDT→USDC`;
      if (!blacklist.has(symUsdtToUsdc)) {
        groups.push({
          sym: symUsdtToUsdc,
          isCrossQuote: true,
          fxBuyToUsd: 1,
          fxSellToUsd: usdcToUsdtRate,
          medianPx: medUsd,
          buyCandidates: bq.USDT.filter((t) => buySet.has(t.exchange)),
          sellCandidates: bq.USDC.filter((t) => sellSet.has(t.exchange)),
        });
      }

      const symUsdcToUsdt = `${base}/USDC→USDT`;
      if (!blacklist.has(symUsdcToUsdt)) {
        groups.push({
          sym: symUsdcToUsdt,
          isCrossQuote: true,
          fxBuyToUsd: usdcToUsdtRate,
          fxSellToUsd: 1,
          medianPx: medUsd,
          buyCandidates: bq.USDC.filter((t) => buySet.has(t.exchange)),
          sellCandidates: bq.USDT.filter((t) => sellSet.has(t.exchange)),
        });
      }
    }

    const opportunities: ArbitrageOpportunity[] = [];
    let collisionCount = 0;
    const seenIds = new Set<string>();
    const activeIds = new Set<string>();

    for (const group of groups) {
      const { sym, isCrossQuote, fxBuyToUsd, fxSellToUsd, medianPx, buyCandidates, sellCandidates } = group;
      if (buyCandidates.length === 0 || sellCandidates.length === 0) continue;

      for (const b of buyCandidates) {
        for (const s of sellCandidates) {
          if (b.exchange === s.exchange) continue;
          const buyAskUsd = b.ask * fxBuyToUsd;
          const sellBidUsd = s.bid * fxSellToUsd;
          if (buyAskUsd <= 0 || sellBidUsd <= buyAskUsd) continue;

          const grossPct = ((sellBidUsd - buyAskUsd) / buyAskUsd) * 100;
          if (grossPct < 0.05 || grossPct > config.max_spread_pct) continue;

          const bMeta = PUBLIC_EXCHANGES[b.exchange];
          const sMeta = PUBLIC_EXCHANGES[s.exchange];
          if (!bMeta || !sMeta) continue;
          const oppId = `${sym}|${b.exchange}|${s.exchange}`;

          // Outlier / ticker collision check
          let isOutlier = false;
          let outlierLabel: string | null = null;
          if (medianPx && medianPx > 0) {
            const bDev = Math.abs(buyAskUsd - medianPx) / medianPx;
            const sDev = Math.abs(sellBidUsd - medianPx) / medianPx;
            if (bDev > 0.35) {
              isOutlier = true;
              outlierLabel = `${bMeta.code} Outlier`;
            } else if (sDev > 0.35) {
              isOutlier = true;
              outlierLabel = `${sMeta.code} Outlier`;
            }
          }

          // Wallet status & chain matching
          const bWallet = this.walletPoller.getWallet(b.exchange, b.base);
          const sWallet = this.walletPoller.getWallet(s.exchange, s.base);

          const [bwSt, bdSt] = ArbitrageEngine.walletLabels(bWallet);
          const [swSt, sdSt] = ArbitrageEngine.walletLabels(sWallet);

          const { sharedChains, chainPaths, bestChain, strictOk, contractCollision, transferFeeCoins } =
            ArbitrageEngine.matchChains(bWallet, sWallet, b.ask);

          const isCollision = contractCollision || (isOutlier && grossPct > 25.0);
          if (isCollision) collisionCount += 1;

          // Fees & Break-Even
          const takerFeePct = (bMeta.taker_fee + sMeta.taker_fee) * 100;
          const transferFeeUsd =
            transferFeeCoins !== null ? roundTo(transferFeeCoins * b.ask, 2) : 0;
          const tradeSize = Math.max(config.trade_size_usd, 10);
          const transferFeePct = (transferFeeUsd / tradeSize) * 100;
          const breakEvenPct = roundTo(takerFeePct + transferFeePct, 2);

          const netPct =
            grossPct - takerFeePct - (config.include_transfer_fee ? transferFeePct : 0);
          if (netPct < config.min_net_pct) continue;

          // Depth & Liquidity estimation
          const minVol24h = Math.min(b.quote_volume_24h || 0, s.quote_volume_24h || 0);
          const topLiqUsd = Math.min(
            b.ask_volume > 0 ? b.ask_volume * b.ask : minVol24h * 0.004,
            s.bid_volume > 0 ? s.bid_volume * s.bid : minVol24h * 0.004,
          );
          const estLiq = Math.max(topLiqUsd, 0);
          let depthLabel: 'Deep' | 'Medium' | 'Thin';
          if (estLiq >= 5000 || minVol24h >= 500_000) {
            depthLabel = 'Deep';
          } else if (estLiq >= 500 || minVol24h >= 50_000) {
            depthLabel = 'Medium';
          } else {
            depthLabel = 'Thin';
          }

          // Persistence & Anti-Spoof score
          seenIds.add(oppId);
          const ticks = (this.persistenceTicks.get(oppId) ?? 0) + 1;
          this.persistenceTicks.set(oppId, ticks);
          let spoofScore: 'L1' | 'L2+' | 'L3+' | 'L4';
          if (ticks >= 5 && depthLabel === 'Deep') {
            spoofScore = 'L4';
          } else if (ticks >= 3 && depthLabel !== 'Thin') {
            spoofScore = 'L3+';
          } else if (ticks >= 2) {
            spoofScore = 'L2+';
          } else {
            spoofScore = 'L1';
          }

          // Transit risk estimation
          let transitRisk: 'low' | 'medium' | 'high';
          if (bestChain && FAST_CHAINS.has(bestChain)) {
            transitRisk = 'low';
          } else if (bestChain === 'ERC20' || bestChain === 'BTC') {
            transitRisk = 'medium';
          } else {
            transitRisk = depthLabel === 'Thin' ? 'high' : 'medium';
          }

          // User filter checkboxes
          if (config.hide_collisions && isCollision) continue;
          if (config.open_wallets_only) {
            if (bwSt === 'Closed' || sdSt === 'Closed') continue;
            const buySynced = (this.walletPoller.getWalletCount?.(b.exchange) ?? 0) > 0;
            const sellSynced = (this.walletPoller.getWalletCount?.(s.exchange) ?? 0) > 0;
            if ((buySynced && bwSt !== 'Open') || (sellSynced && sdSt !== 'Open')) continue;
          }
          if (config.strict_same_chain && !strictOk) continue;
          if (config.break_even_met && netPct <= breakEvenPct) continue;
          if (config.hide_thin_books && depthLabel === 'Thin') continue;
          if (config.filter_transit_risk && transitRisk === 'high') continue;
          if (config.anti_spoof !== 'off') {
            if (ANTI_SPOOF_ORDER[spoofScore] < ANTI_SPOOF_ORDER[config.anti_spoof]) continue;
          }

          activeIds.add(oppId);

          // Lifetime tracking (starts at first appearance and runs live until vanished)
          let firstSeen = this.firstSeenAt.get(oppId);
          if (firstSeen === undefined) {
            firstSeen = nowSec;
            this.firstSeenAt.set(oppId, firstSeen);
          }
          const lifetimeSec = Math.max(0, Math.floor(nowSec - firstSeen));

          // Live Buy & Sell price direction tracking
          const prevBuy = this.prevBuyPrice.get(oppId);
          let buyPriceTrend: 'up' | 'down' | 'flat' = this.lastBuyTrend.get(oppId) ?? 'flat';
          if (prevBuy !== undefined) {
            if (b.ask > prevBuy) {
              buyPriceTrend = 'up';
              this.lastBuyTrend.set(oppId, 'up');
            } else if (b.ask < prevBuy) {
              buyPriceTrend = 'down';
              this.lastBuyTrend.set(oppId, 'down');
            }
          }
          this.prevBuyPrice.set(oppId, b.ask);

          const prevSell = this.prevSellPrice.get(oppId);
          let sellPriceTrend: 'up' | 'down' | 'flat' = this.lastSellTrend.get(oppId) ?? 'flat';
          if (prevSell !== undefined) {
            if (s.bid > prevSell) {
              sellPriceTrend = 'up';
              this.lastSellTrend.set(oppId, 'up');
            } else if (s.bid < prevSell) {
              sellPriceTrend = 'down';
              this.lastSellTrend.set(oppId, 'down');
            }
          }
          this.prevSellPrice.set(oppId, s.bid);

          // Trend & Spread Stability vs previous scans
          const prev = this.prevNetPct.get(oppId);
          let trend: 'up' | 'down' | 'flat';
          if (prev === undefined || Math.abs(netPct - prev) < 0.005) {
            trend = 'flat';
          } else if (netPct > prev) {
            trend = 'up';
          } else {
            trend = 'down';
          }
          this.prevNetPct.set(oppId, netPct);

          let history = this.spreadHistory.get(oppId);
          if (!history) {
            history = [];
            this.spreadHistory.set(oppId, history);
          }
          history.push(netPct);
          if (history.length > 20) history.shift();
          const stability = computeSpreadStability(history);

          const transferEtaMin = bestChain ? estimateChainEtaMin(bestChain) : null;

          // Real L1 / L2 / L3 Order Book Liquidity & $20 / $50 / $100 Profit Target Simulation
          const buyBook = this.depthCache?.getFresh(b.exchange, b.symbol) ?? null;
          const sellBook = this.depthCache?.getFresh(s.exchange, s.symbol) ?? null;

          const l1BuyQty =
            b.ask_volume > 0 ? b.ask_volume : (b.quote_volume_24h * 0.004) / Math.max(buyAskUsd, 1e-12);
          const l1SellQty =
            s.bid_volume > 0 ? s.bid_volume : (s.quote_volume_24h * 0.004) / Math.max(sellBidUsd, 1e-12);

          const asks: [number, number][] =
            buyBook && buyBook.asks.length > 0
              ? fxBuyToUsd === 1
                ? buyBook.asks
                : buyBook.asks.map(([px, qty]) => [px * fxBuyToUsd, qty])
              : [[buyAskUsd, Math.max(l1BuyQty, 0)]];
          const bids: [number, number][] =
            sellBook && sellBook.bids.length > 0
              ? fxSellToUsd === 1
                ? sellBook.bids
                : sellBook.bids.map(([px, qty]) => [px * fxSellToUsd, qty])
              : [[sellBidUsd, Math.max(l1SellQty, 0)]];

          let depthLevel: OrderBookLevel = 'L1';
          if (buyBook && sellBook) {
            depthLevel =
              buyBook.level === 'L3' || sellBook.level === 'L3' ? 'L3' : 'L2';
          } else if (buyBook || sellBook) {
            depthLevel = (buyBook?.level ?? sellBook?.level) === 'L3' ? 'L3' : 'L2';
          }

          const l3OrdersCount =
            (buyBook?.l3_orders_count ?? 0) + (sellBook?.l3_orders_count ?? 0) || undefined;

          const sim = simulateOrderBookArbitrage({
            asks,
            bids,
            depthLevel,
            buyFeeRate: bMeta.taker_fee,
            sellFeeRate: sMeta.taker_fee,
            transferFeeUsd: config.include_transfer_fee ? transferFeeUsd : 0,
          });

          // Refine depthLabel when real L2/L3 executable liquidity is known
          const finalDepthLabel: 'Deep' | 'Medium' | 'Thin' =
            depthLevel !== 'L1'
              ? sim.executable_qty_usdt >= 2500
                ? 'Deep'
                : sim.executable_qty_usdt >= 300
                  ? 'Medium'
                  : 'Thin'
              : depthLabel;

          const netProfitUsd = roundTo(tradeSize * (netPct / 100), 2);
          const cap50 = sim.target_50_capital_usd ?? 0;
          const cap100 = sim.target_100_capital_usd ?? 0;

          const buyAge = Math.max(0, Math.floor((nowMs - b.timestamp_ms) / 1000));
          const sellAge = Math.max(0, Math.floor((nowMs - s.timestamp_ms) / 1000));

          const best = scoreBestArbitrage({
            maxExecutableProfitUsd: sim.max_executable_profit_usd,
            executableQtyUsdt: sim.executable_qty_usdt,
            target50Feasible: sim.target_50_feasible,
            target100Feasible: sim.target_100_feasible,
            buyWithdrawStatus: bwSt,
            sellDepositStatus: sdSt,
            strictChainMatch: strictOk,
            chainPaths,
            transitRisk,
            antiSpoofScore: spoofScore,
            lifetimeSec,
            depthLevel: sim.depth_level,
            buyAgeSec: buyAge,
            sellAgeSec: sellAge,
            netPct,
            breakEvenPct,
            isCollision,
            isOutlier,
          });

          const oppObj: ArbitrageOpportunity = {
            id: oppId,
            pair: sym,
            base: b.base,
            quote: isCrossQuote ? `${b.quote}→${s.quote}` : b.quote,
            buy_quote: b.quote,
            sell_quote: s.quote,
            is_cross_quote: isCrossQuote,
            quote_fx_rate: isCrossQuote ? roundTo(usdcToUsdtRate, 5) : 1,
            buy_exchange: b.exchange,
            buy_exchange_name: bMeta.name,
            buy_code: bMeta.code,
            buy_url: formatTradeUrl(bMeta, b.base, b.quote),
            sell_exchange: s.exchange,
            sell_exchange_name: sMeta.name,
            sell_code: sMeta.code,
            sell_url: formatTradeUrl(sMeta, s.base, s.quote),
            buy_withdraw_status: bwSt,
            buy_deposit_status: bdSt,
            sell_withdraw_status: swSt,
            sell_deposit_status: sdSt,
            shared_chains: sharedChains,
            chain_paths: chainPaths,
            best_chain: bestChain,
            transfer_eta_min: transferEtaMin,
            strict_chain_match: strictOk,
            buy_price: b.ask,
            sell_price: s.bid,
            buy_price_trend: buyPriceTrend,
            sell_price_trend: sellPriceTrend,
            buy_age_sec: buyAge,
            sell_age_sec: sellAge,
            gross_pct: roundTo(grossPct, 3),
            net_pct: roundTo(netPct, 3),
            break_even_pct: breakEvenPct,
            trend,
            spread_stability_score: stability.score,
            spread_stability_label: stability.label,
            taker_fee_pct: roundTo(takerFeePct, 3),
            transfer_fee_usd: transferFeeUsd,
            net_profit_usd: netProfitUsd,
            book_depth_label: finalDepthLabel,
            depth_level: sim.depth_level,
            buy_liquidity_usd: sim.buy_liquidity_usd,
            sell_liquidity_usd: sim.sell_liquidity_usd,
            executable_qty_usdt: sim.executable_qty_usdt,
            max_executable_profit_usd: sim.max_executable_profit_usd,
            optimal_capital_usd: sim.optimal_capital_usd,
            optimal_roi_pct: sim.optimal_roi_pct,
            buy_slippage_pct: sim.buy_slippage_pct,
            sell_slippage_pct: sim.sell_slippage_pct,
            total_slippage_pct: sim.total_slippage_pct,
            target_20_capital_usd: sim.target_20_capital_usd,
            target_20_feasible: sim.target_20_feasible,
            target_50_capital_usd: sim.target_50_capital_usd,
            target_50_feasible: sim.target_50_feasible,
            target_100_capital_usd: sim.target_100_capital_usd,
            target_100_feasible: sim.target_100_feasible,
            l3_orders_count: l3OrdersCount,
            cap_50_value: cap50,
            cap_100_value: cap100,
            est_liquidity_usd: sim.executable_qty_usdt > 0 ? sim.executable_qty_usdt : roundTo(estLiq, 2),
            is_collision: isCollision,
            collision_reason: contractCollision ? 'Contract mismatch' : outlierLabel,
            is_outlier: isOutlier,
            outlier_label: outlierLabel,
            transit_risk: transitRisk,
            anti_spoof_score: spoofScore,
            first_seen_at: firstSeen,
            lifetime_sec: lifetimeSec,
            best_score: best.score,
            best_grade: best.grade,
            best_reasons: best.reasons,
            detected_at: nowSec,
          };

          opportunities.push(oppObj);

          // Update active snapshot for completed-opportunity history tracking
          if (!isCollision) {
            const existingSnap = this.activeSnapshots.get(oppId);
            if (!existingSnap) {
              this.activeSnapshots.set(oppId, {
                id: oppId,
                pair: sym,
                base: b.base,
                quote: oppObj.quote,
                buy_exchange: b.exchange,
                buy_exchange_name: bMeta.name,
                sell_exchange: s.exchange,
                sell_exchange_name: sMeta.name,
                best_chain: bestChain,
                transfer_eta_min: transferEtaMin,
                first_seen_at: firstSeen,
                vanished_at: nowSec,
                lifetime_sec: lifetimeSec,
                peak_net_pct: oppObj.net_pct,
                last_net_pct: oppObj.net_pct,
                peak_exec_profit_usd: sim.max_executable_profit_usd,
                last_exec_profit_usd: sim.max_executable_profit_usd,
                peak_executable_qty_usdt: sim.executable_qty_usdt,
                peak_score: best.score,
                best_grade: best.grade,
                spread_stability_score: stability.score,
                target_50_met: sim.target_50_feasible,
                target_100_met: sim.target_100_feasible,
                samples_count: 1,
              });
            } else {
              existingSnap.vanished_at = nowSec;
              existingSnap.lifetime_sec = lifetimeSec;
              existingSnap.last_net_pct = oppObj.net_pct;
              existingSnap.last_exec_profit_usd = sim.max_executable_profit_usd;
              existingSnap.spread_stability_score = stability.score;
              existingSnap.samples_count += 1;
              if (bestChain) {
                existingSnap.best_chain = bestChain;
                existingSnap.transfer_eta_min = transferEtaMin;
              }
              if (oppObj.net_pct > existingSnap.peak_net_pct) {
                existingSnap.peak_net_pct = oppObj.net_pct;
              }
              if (sim.max_executable_profit_usd > existingSnap.peak_exec_profit_usd) {
                existingSnap.peak_exec_profit_usd = sim.max_executable_profit_usd;
              }
              if (sim.executable_qty_usdt > existingSnap.peak_executable_qty_usdt) {
                existingSnap.peak_executable_qty_usdt = sim.executable_qty_usdt;
              }
              if (best.score > existingSnap.peak_score) {
                existingSnap.peak_score = best.score;
                existingSnap.best_grade = best.grade;
              }
              if (sim.target_50_feasible) existingSnap.target_50_met = true;
              if (sim.target_100_feasible) existingSnap.target_100_met = true;
            }
          }
        }
      }
    }

    // Clean up vanished persistence, lifetime, spread history, and finalize completed opportunities
    const vanished: CompletedOpportunityRecord[] = [];
    for (const oldId of Array.from(this.persistenceTicks.keys())) {
      if (!seenIds.has(oldId)) {
        this.persistenceTicks.delete(oldId);
      }
    }
    for (const oldId of Array.from(this.firstSeenAt.keys())) {
      if (!activeIds.has(oldId)) {
        const snap = this.activeSnapshots.get(oldId);
        if (snap) {
          snap.vanished_at = nowSec;
          snap.lifetime_sec = Math.max(1, Math.floor(nowSec - snap.first_seen_at));
          vanished.push(snap);
          this.activeSnapshots.delete(oldId);
        }
        this.firstSeenAt.delete(oldId);
        this.prevBuyPrice.delete(oldId);
        this.prevSellPrice.delete(oldId);
        this.lastBuyTrend.delete(oldId);
        this.lastSellTrend.delete(oldId);
        this.prevNetPct.delete(oldId);
        this.spreadHistory.delete(oldId);
      }
    }

    // Sort: pinned first, then highest net_pct
    const pinnedSet = new Set(config.pinned_ids);
    opportunities.sort((a, b) => {
      const aPin = pinnedSet.has(a.id) ? 0 : 1;
      const bPin = pinnedSet.has(b.id) ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      return b.net_pct - a.net_pct;
    });

    // Background L2/L3 depth hydration: prioritize Best S/A & $20+/$50+/$100+ targets, then top 80
    if (this.depthCache) {
      const enqueuedOpps = opportunities.slice(0, 80);
      for (const opp of enqueuedOpps) {
        const isPriority =
          opp.best_grade === 'S' ||
          opp.best_grade === 'A' ||
          Boolean(opp.target_20_feasible) ||
          opp.target_50_feasible ||
          opp.target_100_feasible;
        const buySym = `${opp.base}/${opp.buy_quote || opp.quote}`;
        const sellSym = `${opp.base}/${opp.sell_quote || opp.quote}`;
        this.depthCache.enqueue(opp.buy_exchange, buySym, isPriority);
        this.depthCache.enqueue(opp.sell_exchange, sellSym, isPriority);
      }
    }

    this.lastCollisionCount = collisionCount;

    const stats: ScanStats = {
      collisions_count: collisionCount,
      paused_wallets_count: this.walletPoller.countPausedWallets(),
      total_opportunities: opportunities.length,
    };

    return {
      opportunities,
      stats,
      vanished,
    };
  }

  public static walletLabels(cw: CoinWalletStatus | null): [string, string] {
    if (!cw) return ['Check', 'Check'];
    const w =
      cw.withdraw_enabled === true
        ? 'Open'
        : cw.withdraw_enabled === false
          ? 'Closed'
          : 'Check';
    const d =
      cw.deposit_enabled === true ? 'Open' : cw.deposit_enabled === false ? 'Closed' : 'Check';
    return [w, d];
  }

  public static matchChains(
    buyW: CoinWalletStatus | null,
    sellW: CoinWalletStatus | null,
    buyPrice = 0,
  ): {
    sharedChains: string[];
    chainPaths: ChainPathInfo[];
    bestChain: string | null;
    strictOk: boolean;
    contractCollision: boolean;
    transferFeeCoins: number | null;
  } {
    if (
      !buyW ||
      !sellW ||
      Object.keys(buyW.networks).length === 0 ||
      Object.keys(sellW.networks).length === 0
    ) {
      return {
        sharedChains: [],
        chainPaths: [],
        bestChain: null,
        strictOk: false,
        contractCollision: false,
        transferFeeCoins: null,
      };
    }

    const rawPaths: ChainPathInfo[] = [];
    let contractCollision = false;

    for (const [netName, bNet] of Object.entries(buyW.networks)) {
      const sNet = sellW.networks[netName];
      if (!sNet) continue;

      let contractVerified = false;
      if (bNet.contract_address && sNet.contract_address) {
        if (bNet.contract_address.toLowerCase() !== sNet.contract_address.toLowerCase()) {
          contractCollision = true;
          continue;
        }
        contractVerified = true;
      }

      if (bNet.withdraw_enabled === true && sNet.deposit_enabled === true) {
        const feeCoins = bNet.withdraw_fee ?? null;
        const feeUsd = feeCoins !== null && buyPrice > 0 ? roundTo(feeCoins * buyPrice, 2) : null;
        const speed: 'fast' | 'medium' | 'slow' = FAST_CHAINS.has(netName)
          ? 'fast'
          : netName === 'BTC' || netName === 'ERC20'
            ? 'slow'
            : 'medium';

        rawPaths.push({
          network: netName,
          withdraw_fee_coins: feeCoins,
          withdraw_fee_usd: feeUsd,
          contract_verified: contractVerified,
          speed,
          eta_min: estimateChainEtaMin(netName),
          is_best: false,
        });
      }
    }

    // Sort verified paths: lowest known USD fee first, then fast chains before ERC20/BTC
    const speedRank = { fast: 0, medium: 1, slow: 2 };
    rawPaths.sort((a, b) => {
      if (a.withdraw_fee_usd !== null && b.withdraw_fee_usd !== null) {
        if (a.withdraw_fee_usd !== b.withdraw_fee_usd) {
          return a.withdraw_fee_usd - b.withdraw_fee_usd;
        }
      } else if (a.withdraw_fee_usd !== null) {
        return -1;
      } else if (b.withdraw_fee_usd !== null) {
        return 1;
      }
      if (speedRank[a.speed] !== speedRank[b.speed]) {
        return speedRank[a.speed] - speedRank[b.speed];
      }
      return a.network.localeCompare(b.network);
    });

    if (rawPaths.length > 0) {
      rawPaths[0].is_best = true;
    }

    const sharedChains = rawPaths.map((p) => p.network);
    const bestChain = rawPaths[0]?.network ?? null;
    const bestFee = rawPaths[0]?.withdraw_fee_coins ?? null;

    return {
      sharedChains,
      chainPaths: rawPaths,
      bestChain,
      strictOk: sharedChains.length > 0,
      contractCollision,
      transferFeeCoins: bestFee,
    };
  }
}
