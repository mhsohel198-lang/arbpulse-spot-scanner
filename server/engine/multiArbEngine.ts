/**
 * Multi-Strategy Arbitrage Engine (100% Phase 1 No-API Public Data):
 *  1. Intra-Exchange Triangular Arbitrage (0-transfer, 3-leg cycle inside one exchange)
 *  5. Reverse-Arb / Paired Round-Trip Loops (A->B Coin X + B->A Coin Y, zero USDT rebalancing)
 *  6. BTC / ETH Quote Cross-Arbitrage (ALT/BTC or ALT/ETH <-> ALT/USDT across exchanges)
 */
import { ArbitrageOpportunity, ScannerConfig, TickerData } from '../core/models';
import { formatTradeUrl, PUBLIC_EXCHANGES } from '../exchanges/registry';
import { ArbitrageEngine, estimateChainEtaMin, median, WalletLookup } from './arbitrageEngine';

const LEVERAGED_TOKEN_RE = /(?:[2-5][LS]|BULL|BEAR|3X|5X)$/;
const TRI_BRIDGES = ['BTC', 'ETH', 'USDC', 'SOL', 'BNB', 'TRX'];
const STABLE_BASES = new Set(['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDD', 'PYUSD', 'BUSD', 'USD1']);

function roundTo(val: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

// ==================== #1 INTRA-EXCHANGE TRIANGULAR ARBITRAGE ====================

export interface TriangularLeg {
  step: number;
  action: 'BUY' | 'SELL';
  symbol: string;
  price: number;
  url: string;
}

export interface TriangularOpportunity {
  id: string;
  exchange: string;
  exchange_name: string;
  exchange_code: string;
  path_label: string; // e.g. USDT → BTC → SOL → USDT
  start_asset: string;
  bridge_asset: string;
  mid_asset: string;
  gross_pct: number;
  taker_fee_total_pct: number;
  net_pct: number;
  est_profit_usd: number;
  min_leg_volume_24h: number;
  legs: TriangularLeg[];
  detected_at: number;
}

export function scanTriangularArbitrage(
  tickersByExchange: Record<string, Record<string, TickerData>>,
  config: ScannerConfig,
  nowSec = Date.now() / 1000,
): TriangularOpportunity[] {
  const nowMs = Math.floor(nowSec * 1000);
  const activeExchanges = new Set<string>([...config.buy_exchanges, ...config.sell_exchanges]);
  const tradeSize = Math.max(config.trade_size_usd, 10);
  const results: TriangularOpportunity[] = [];

  for (const exId of activeExchanges) {
    const meta = PUBLIC_EXCHANGES[exId];
    const exTickers = tickersByExchange[exId];
    if (!meta || !exTickers) continue;

    // Filter fresh valid tickers
    const fresh: Record<string, TickerData> = {};
    for (const [sym, t] of Object.entries(exTickers)) {
      if (t.bid <= 0 || t.ask <= 0) continue;
      if (t.base.length > 3 && LEVERAGED_TOKEN_RE.test(t.base)) continue;
      const ageSec = Math.max(0, Math.floor((nowMs - t.timestamp_ms) / 1000));
      if (ageSec > 120) continue;
      fresh[sym] = t;
    }

    const feeMul = 1 - meta.taker_fee;
    const totalFeePct = roundTo(meta.taker_fee * 3 * 100, 3);

    for (const bridge of TRI_BRIDGES) {
      const bridgeUsdt = fresh[`${bridge}/USDT`];
      if (!bridgeUsdt || bridgeUsdt.ask <= 0 || bridgeUsdt.bid <= 0) continue;

      for (const t of Object.values(fresh)) {
        if (t.quote !== bridge) continue;
        const mid = t.base;
        if (mid === 'USDT' || mid === bridge || STABLE_BASES.has(mid)) continue;
        const midUsdt = fresh[`${mid}/USDT`];
        if (!midUsdt || midUsdt.ask <= 0 || midUsdt.bid <= 0) continue;

        const minVol = Math.min(
          bridgeUsdt.quote_volume_24h || 0,
          midUsdt.quote_volume_24h || 0,
          (t.quote_volume_24h || 0) * bridgeUsdt.bid,
        );
        if (minVol < 5_000) continue;

        // Direction A: USDT -> BRIDGE (buy) -> MID (buy MID/BRIDGE) -> USDT (sell MID/USDT)
        const grossA = (1 / bridgeUsdt.ask) * (1 / t.ask) * midUsdt.bid;
        const netA = grossA * feeMul * feeMul * feeMul;
        const grossPctA = (grossA - 1) * 100;
        const netPctA = (netA - 1) * 100;

        if (netPctA >= Math.max(0.05, config.min_net_pct) && grossPctA <= config.max_spread_pct) {
          results.push({
            id: `tri|${exId}|USDT->${bridge}->${mid}->USDT`,
            exchange: exId,
            exchange_name: meta.name,
            exchange_code: meta.code,
            path_label: `USDT → ${bridge} → ${mid} → USDT`,
            start_asset: 'USDT',
            bridge_asset: bridge,
            mid_asset: mid,
            gross_pct: roundTo(grossPctA, 3),
            taker_fee_total_pct: totalFeePct,
            net_pct: roundTo(netPctA, 3),
            est_profit_usd: roundTo(tradeSize * (netPctA / 100), 2),
            min_leg_volume_24h: roundTo(minVol, 0),
            legs: [
              {
                step: 1,
                action: 'BUY',
                symbol: `${bridge}/USDT`,
                price: bridgeUsdt.ask,
                url: formatTradeUrl(meta, bridge, 'USDT'),
              },
              {
                step: 2,
                action: 'BUY',
                symbol: `${mid}/${bridge}`,
                price: t.ask,
                url: formatTradeUrl(meta, mid, bridge),
              },
              {
                step: 3,
                action: 'SELL',
                symbol: `${mid}/USDT`,
                price: midUsdt.bid,
                url: formatTradeUrl(meta, mid, 'USDT'),
              },
            ],
            detected_at: nowSec,
          });
        }

        // Direction B: USDT -> MID (buy MID/USDT) -> BRIDGE (sell MID/BRIDGE) -> USDT (sell BRIDGE/USDT)
        const grossB = (1 / midUsdt.ask) * t.bid * bridgeUsdt.bid;
        const netB = grossB * feeMul * feeMul * feeMul;
        const grossPctB = (grossB - 1) * 100;
        const netPctB = (netB - 1) * 100;

        if (netPctB >= Math.max(0.05, config.min_net_pct) && grossPctB <= config.max_spread_pct) {
          results.push({
            id: `tri|${exId}|USDT->${mid}->${bridge}->USDT`,
            exchange: exId,
            exchange_name: meta.name,
            exchange_code: meta.code,
            path_label: `USDT → ${mid} → ${bridge} → USDT`,
            start_asset: 'USDT',
            bridge_asset: bridge,
            mid_asset: mid,
            gross_pct: roundTo(grossPctB, 3),
            taker_fee_total_pct: totalFeePct,
            net_pct: roundTo(netPctB, 3),
            est_profit_usd: roundTo(tradeSize * (netPctB / 100), 2),
            min_leg_volume_24h: roundTo(minVol, 0),
            legs: [
              {
                step: 1,
                action: 'BUY',
                symbol: `${mid}/USDT`,
                price: midUsdt.ask,
                url: formatTradeUrl(meta, mid, 'USDT'),
              },
              {
                step: 2,
                action: 'SELL',
                symbol: `${mid}/${bridge}`,
                price: t.bid,
                url: formatTradeUrl(meta, mid, bridge),
              },
              {
                step: 3,
                action: 'SELL',
                symbol: `${bridge}/USDT`,
                price: bridgeUsdt.bid,
                url: formatTradeUrl(meta, bridge, 'USDT'),
              },
            ],
            detected_at: nowSec,
          });
        }
      }
    }
  }

  results.sort((a, b) => b.net_pct - a.net_pct);
  return results.slice(0, 150);
}

// ==================== #5 REVERSE-ARB / PAIRED ROUND-TRIP LOOPS ====================

export interface ReverseLoopOpportunity {
  id: string;
  exchange_a: string;
  exchange_a_name: string;
  exchange_b: string;
  exchange_b_name: string;
  leg1_pair: string;
  leg1_chain: string | null;
  leg1_net_pct: number;
  leg1_exec_profit_usd: number;
  leg1_buy_url: string;
  leg1_sell_url: string;
  leg2_pair: string;
  leg2_chain: string | null;
  leg2_net_pct: number;
  leg2_exec_profit_usd: number;
  leg2_buy_url: string;
  leg2_sell_url: string;
  combined_net_pct: number;
  combined_profit_usd: number;
  combined_exec_profit_usd: number;
  parallel_eta_min: number | null;
  both_wallets_open: boolean;
}

export function scanReverseLoops(opportunities: ArbitrageOpportunity[]): ReverseLoopOpportunity[] {
  const valid = opportunities.filter(
    (o) => !o.is_cross_quote && !o.is_collision && !o.is_outlier && o.net_pct > 0,
  );

  // Group top 8 opps per directed exchange pair (buy -> sell)
  const byDir = new Map<string, ArbitrageOpportunity[]>();
  for (const opp of valid) {
    const key = `${opp.buy_exchange}|${opp.sell_exchange}`;
    let arr = byDir.get(key);
    if (!arr) {
      arr = [];
      byDir.set(key, arr);
    }
    if (arr.length < 8) arr.push(opp);
  }

  const loops: ReverseLoopOpportunity[] = [];
  const seenPairs = new Set<string>();

  for (const [dirKey, forwardList] of byDir.entries()) {
    const [exA, exB] = dirKey.split('|');
    const canonicalExPair = exA < exB ? `${exA}|${exB}` : `${exB}|${exA}`;
    if (seenPairs.has(canonicalExPair)) continue;

    const reverseList = byDir.get(`${exB}|${exA}`);
    if (!reverseList || reverseList.length === 0) continue;
    seenPairs.add(canonicalExPair);

    // Pair top 3 forward x top 3 reverse (distinct coins)
    for (const f of forwardList.slice(0, 3)) {
      for (const r of reverseList.slice(0, 3)) {
        if (f.base === r.base) continue;
        const combinedNetPct = roundTo(f.net_pct + r.net_pct, 3);
        const combinedProfitUsd = roundTo(f.net_profit_usd + r.net_profit_usd, 2);
        const combinedExecProfitUsd = roundTo(
          (f.max_executable_profit_usd ?? 0) + (r.max_executable_profit_usd ?? 0),
          2,
        );
        const eta1 = f.transfer_eta_min ?? null;
        const eta2 = r.transfer_eta_min ?? null;
        const parallelEta =
          eta1 !== null && eta2 !== null ? Math.max(eta1, eta2) : eta1 ?? eta2;
        const bothOpen =
          f.buy_withdraw_status === 'Open' &&
          f.sell_deposit_status === 'Open' &&
          r.buy_withdraw_status === 'Open' &&
          r.sell_deposit_status === 'Open';

        loops.push({
          id: `loop|${exA}<->${exB}|${f.pair}|${r.pair}`,
          exchange_a: exA,
          exchange_a_name: f.buy_exchange_name,
          exchange_b: exB,
          exchange_b_name: f.sell_exchange_name,
          leg1_pair: f.pair,
          leg1_chain: f.best_chain,
          leg1_net_pct: f.net_pct,
          leg1_exec_profit_usd: f.max_executable_profit_usd ?? 0,
          leg1_buy_url: f.buy_url,
          leg1_sell_url: f.sell_url,
          leg2_pair: r.pair,
          leg2_chain: r.best_chain,
          leg2_net_pct: r.net_pct,
          leg2_exec_profit_usd: r.max_executable_profit_usd ?? 0,
          leg2_buy_url: r.buy_url,
          leg2_sell_url: r.sell_url,
          combined_net_pct: combinedNetPct,
          combined_profit_usd: combinedProfitUsd,
          combined_exec_profit_usd: combinedExecProfitUsd,
          parallel_eta_min: parallelEta,
          both_wallets_open: bothOpen,
        });
      }
    }
  }

  loops.sort(
    (a, b) =>
      b.combined_exec_profit_usd - a.combined_exec_profit_usd ||
      b.combined_net_pct - a.combined_net_pct,
  );
  return loops.slice(0, 120);
}

// ==================== #6 BTC / ETH QUOTE CROSS-ARBITRAGE ====================

export interface BtcEthCrossOpportunity {
  id: string;
  base: string;
  quote_bridge: 'BTC' | 'ETH';
  direction: string; // e.g. BTC → USDT or USDT → BTC
  buy_exchange: string;
  buy_exchange_name: string;
  buy_symbol: string;
  buy_price_raw: number;
  buy_price_usd: number;
  buy_url: string;
  sell_exchange: string;
  sell_exchange_name: string;
  sell_symbol: string;
  sell_price_raw: number;
  sell_price_usd: number;
  sell_url: string;
  bridge_fx_usd: number;
  best_chain: string | null;
  transfer_eta_min: number | null;
  buy_withdraw_status: string;
  sell_deposit_status: string;
  gross_pct: number;
  net_pct: number;
  est_profit_usd: number;
  min_volume_24h_usd: number;
  detected_at: number;
}

export function scanBtcEthCrossArbitrage(
  tickersByExchange: Record<string, Record<string, TickerData>>,
  walletPoller: WalletLookup,
  config: ScannerConfig,
  nowSec = Date.now() / 1000,
): BtcEthCrossOpportunity[] {
  const nowMs = Math.floor(nowSec * 1000);
  const buySet = new Set(config.buy_exchanges);
  const sellSet = new Set(config.sell_exchanges);
  const activeUnion = new Set<string>([...buySet, ...sellSet]);
  const tradeSize = Math.max(config.trade_size_usd, 10);

  const btcMids: number[] = [];
  const ethMids: number[] = [];
  const byBase = new Map<string, { USDT: TickerData[]; BTC: TickerData[]; ETH: TickerData[] }>();

  for (const exId of activeUnion) {
    const exTickers = tickersByExchange[exId];
    if (!exTickers) continue;
    for (const t of Object.values(exTickers)) {
      if (t.bid <= 0 || t.ask <= 0) continue;
      if (t.base.length > 3 && LEVERAGED_TOKEN_RE.test(t.base)) continue;
      const ageSec = Math.max(0, Math.floor((nowMs - t.timestamp_ms) / 1000));
      if (ageSec > 120) continue;

      if (t.base === 'BTC' && t.quote === 'USDT') btcMids.push((t.bid + t.ask) / 2);
      if (t.base === 'ETH' && t.quote === 'USDT') ethMids.push((t.bid + t.ask) / 2);

      if (
        (t.quote === 'USDT' || t.quote === 'BTC' || t.quote === 'ETH') &&
        !STABLE_BASES.has(t.base) &&
        t.base !== 'BTC' &&
        t.base !== 'ETH'
      ) {
        let bucket = byBase.get(t.base);
        if (!bucket) {
          bucket = { USDT: [], BTC: [], ETH: [] };
          byBase.set(t.base, bucket);
        }
        bucket[t.quote].push(t);
      }
    }
  }

  const btcUsd = median(btcMids);
  const ethUsd = median(ethMids);
  const results: BtcEthCrossOpportunity[] = [];

  const evalBridge = (
    base: string,
    bridge: 'BTC' | 'ETH',
    bridgeUsd: number,
    bridgeTickers: TickerData[],
    usdtTickers: TickerData[],
  ) => {
    const evalPairs = (
      buys: TickerData[],
      sells: TickerData[],
      fxBuy: number,
      fxSell: number,
      direction: string,
    ) => {
      for (const b of buys) {
        if (!buySet.has(b.exchange)) continue;
        for (const s of sells) {
          if (!sellSet.has(s.exchange) || b.exchange === s.exchange) continue;
          const bMeta = PUBLIC_EXCHANGES[b.exchange];
          const sMeta = PUBLIC_EXCHANGES[s.exchange];
          if (!bMeta || !sMeta) continue;

          const buyUsd = b.ask * fxBuy;
          const sellUsd = s.bid * fxSell;
          if (buyUsd <= 0 || sellUsd <= buyUsd) continue;

          const grossPct = ((sellUsd - buyUsd) / buyUsd) * 100;
          if (grossPct < 0.2 || grossPct > config.max_spread_pct) continue;

          const bWallet = walletPoller.getWallet(b.exchange, base);
          const sWallet = walletPoller.getWallet(s.exchange, base);
          const [bwSt] = ArbitrageEngine.walletLabels(bWallet);
          const [, sdSt] = ArbitrageEngine.walletLabels(sWallet);

          if (config.open_wallets_only && (bwSt === 'Closed' || sdSt === 'Closed')) continue;

          const { bestChain, transferFeeCoins } = ArbitrageEngine.matchChains(bWallet, sWallet, buyUsd);
          const transferFeeUsd =
            transferFeeCoins !== null ? roundTo(transferFeeCoins * buyUsd, 2) : 0;

          // Include both legs' taker fees + 0.1% BTC/ETH conversion leg fee
          const feePct = (bMeta.taker_fee + sMeta.taker_fee + 0.001) * 100;
          const transferFeePct = config.include_transfer_fee ? (transferFeeUsd / tradeSize) * 100 : 0;
          const netPct = grossPct - feePct - transferFeePct;
          if (netPct < config.min_net_pct) continue;

          const buyVolUsd = (b.quote_volume_24h || 0) * fxBuy;
          const sellVolUsd = (s.quote_volume_24h || 0) * fxSell;
          const minVolUsd = Math.min(buyVolUsd, sellVolUsd);
          if (minVolUsd < 5_000) continue;

          results.push({
            id: `xquote|${base}|${direction}|${b.exchange}|${s.exchange}`,
            base,
            quote_bridge: bridge,
            direction,
            buy_exchange: b.exchange,
            buy_exchange_name: bMeta.name,
            buy_symbol: b.symbol,
            buy_price_raw: b.ask,
            buy_price_usd: roundTo(buyUsd, 6),
            buy_url: formatTradeUrl(bMeta, b.base, b.quote),
            sell_exchange: s.exchange,
            sell_exchange_name: sMeta.name,
            sell_symbol: s.symbol,
            sell_price_raw: s.bid,
            sell_price_usd: roundTo(sellUsd, 6),
            sell_url: formatTradeUrl(sMeta, s.base, s.quote),
            bridge_fx_usd: roundTo(bridgeUsd, 2),
            best_chain: bestChain,
            transfer_eta_min: bestChain ? estimateChainEtaMin(bestChain) : null,
            buy_withdraw_status: bwSt,
            sell_deposit_status: sdSt,
            gross_pct: roundTo(grossPct, 3),
            net_pct: roundTo(netPct, 3),
            est_profit_usd: roundTo(tradeSize * (netPct / 100), 2),
            min_volume_24h_usd: roundTo(minVolUsd, 0),
            detected_at: nowSec,
          });
        }
      }
    };

    evalPairs(bridgeTickers, usdtTickers, bridgeUsd, 1, `${bridge}→USDT`);
    evalPairs(usdtTickers, bridgeTickers, 1, bridgeUsd, `USDT→${bridge}`);
  };

  for (const [base, b] of byBase.entries()) {
    if (b.USDT.length === 0) continue;
    if (btcUsd && btcUsd > 0 && b.BTC.length > 0) {
      evalBridge(base, 'BTC', btcUsd, b.BTC, b.USDT);
    }
    if (ethUsd && ethUsd > 0 && b.ETH.length > 0) {
      evalBridge(base, 'ETH', ethUsd, b.ETH, b.USDT);
    }
  }

  results.sort((a, b) => b.net_pct - a.net_pct);
  return results.slice(0, 150);
}
