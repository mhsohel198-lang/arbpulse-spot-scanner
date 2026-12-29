import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AnalyticsStore } from './analytics/analyticsStore';
import { ArbitrageEngine, WalletLookup } from './engine/arbitrageEngine';
import { TickerSource } from './exchanges/connectorManager';
import {
  CoinWalletStatus,
  createDefaultConfig,
  sanitizeConfig,
  TickerData,
} from './core/models';
import { getAllPublicExchangeIds } from './exchanges/registry';
import { normalizeChain, PublicWalletPoller } from './exchanges/walletPoller';
import {
  scanBtcEthCrossArbitrage,
  scanReverseLoops,
  scanTriangularArbitrage,
} from './engine/multiArbEngine';
import { scanSpotFuturesArbitrage } from './exchanges/futuresPoller';

function makeTicker(
  exchange: string,
  symbol: string,
  bid: number,
  ask: number,
  nowMs: number,
  quoteVol = 1_000_000,
): TickerData {
  const [base, quote] = symbol.split('/');
  return {
    exchange,
    symbol,
    base,
    quote,
    bid,
    ask,
    last: (bid + ask) / 2,
    quote_volume_24h: quoteVol,
    bid_volume: 100,
    ask_volume: 100,
    timestamp_ms: nowMs,
  };
}

function makeWalletLookup(map: Record<string, Record<string, CoinWalletStatus>>): WalletLookup {
  return {
    getWallet(exId, coin) {
      return map[exId]?.[coin.toUpperCase()] ?? null;
    },
    countPausedWallets() {
      let n = 0;
      for (const ex of Object.values(map)) {
        for (const cw of Object.values(ex)) {
          if (cw.deposit_enabled === false || cw.withdraw_enabled === false) n += 1;
        }
      }
      return n;
    },
  };
}

test('normalizeChain maps common network aliases to canonical IDs', () => {
  assert.equal(normalizeChain('ERC-20'), 'ERC20');
  assert.equal(normalizeChain('Ethereum Network'), 'ERC20');
  assert.equal(normalizeChain('BSC(BEP20)'), 'BEP20');
  assert.equal(normalizeChain('Solana'), 'SOL');
  assert.equal(normalizeChain('Arbitrum One'), 'ARBITRUM');
  assert.equal(normalizeChain(''), 'NATIVE');
  assert.equal(normalizeChain(null), 'NATIVE');
});

test('ArbitrageEngine calculates gross/net spread, fees, chain match, and profit accurately', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'SOL/USDT': makeTicker('kucoin', 'SOL/USDT', 99.8, 100.0, nowMs, 2_000_000),
      },
      gate: {
        'SOL/USDT': makeTicker('gate', 'SOL/USDT', 102.0, 102.2, nowMs, 2_000_000),
      },
    },
  };

  const wallets = makeWalletLookup({
    kucoin: {
      SOL: {
        exchange: 'kucoin',
        coin: 'SOL',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          SOL: {
            network: 'SOL',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 0.01,
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
    },
    gate: {
      SOL: {
        exchange: 'gate',
        coin: 'SOL',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          SOL: {
            network: 'SOL',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 0.02,
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
    },
  });

  const engine = new ArbitrageEngine(tickerSource, wallets);
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  cfg.trade_size_usd = 1000;

  const { opportunities, stats } = engine.scan(cfg, nowSec);
  assert.equal(opportunities.length, 1);
  assert.equal(stats.total_opportunities, 1);

  const opp = opportunities[0];
  assert.equal(opp.pair, 'SOL/USDT');
  assert.equal(opp.buy_exchange, 'kucoin');
  assert.equal(opp.sell_exchange, 'gate');
  assert.equal(opp.gross_pct, 2.0);
  // kucoin 0.1% + gate 0.1% = 0.2% taker fee; transfer fee = 0.01 * 100 = $1.00 = 0.1% on $1000
  assert.equal(opp.taker_fee_pct, 0.2);
  assert.equal(opp.transfer_fee_usd, 1.0);
  assert.equal(opp.net_pct, 1.7);
  assert.equal(opp.net_profit_usd, 17.0);
  assert.equal(opp.best_chain, 'SOL');
  assert.equal(opp.strict_chain_match, true);
  assert.equal(opp.buy_withdraw_status, 'Open');
  assert.equal(opp.sell_deposit_status, 'Open');
  assert.equal(opp.transit_risk, 'low');
});

test('ArbitrageEngine detects contract collisions and filters closed wallets', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'FOO/USDT': makeTicker('kucoin', 'FOO/USDT', 0.99, 1.0, nowMs),
        'BAR/USDT': makeTicker('kucoin', 'BAR/USDT', 0.99, 1.0, nowMs),
      },
      bitget: {
        'FOO/USDT': makeTicker('bitget', 'FOO/USDT', 1.1, 1.11, nowMs),
        'BAR/USDT': makeTicker('bitget', 'BAR/USDT', 1.05, 1.06, nowMs),
      },
    },
  };

  const wallets = makeWalletLookup({
    kucoin: {
      FOO: {
        exchange: 'kucoin',
        coin: 'FOO',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          ERC20: {
            network: 'ERC20',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 1,
            contract_address: '0xAAA',
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
      BAR: {
        exchange: 'kucoin',
        coin: 'BAR',
        deposit_enabled: true,
        withdraw_enabled: false, // Closed withdraw
        networks: {},
        source: 'public_api',
        updated_at: nowSec,
      },
    },
    bitget: {
      FOO: {
        exchange: 'bitget',
        coin: 'FOO',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {
          ERC20: {
            network: 'ERC20',
            deposit_enabled: true,
            withdraw_enabled: true,
            withdraw_fee: 1,
            contract_address: '0xBBB', // Mismatched contract
          },
        },
        source: 'public_api',
        updated_at: nowSec,
      },
      BAR: {
        exchange: 'bitget',
        coin: 'BAR',
        deposit_enabled: true,
        withdraw_enabled: true,
        networks: {},
        source: 'public_api',
        updated_at: nowSec,
      },
    },
  });

  const engine = new ArbitrageEngine(tickerSource, wallets);
  const cfg = createDefaultConfig(['kucoin', 'bitget']);

  const res1 = engine.scan(cfg, nowSec);
  assert.equal(res1.opportunities.length, 0);
  assert.equal(res1.stats.collisions_count, 1);
  assert.equal(res1.stats.paused_wallets_count, 1);

  // Turning off hide_collisions and open_wallets_only reveals both
  cfg.hide_collisions = false;
  cfg.open_wallets_only = false;
  const res2 = engine.scan(cfg, nowSec);
  assert.equal(res2.opportunities.length, 2);
  const foo = res2.opportunities.find((o) => o.pair === 'FOO/USDT');
  assert.equal(foo?.is_collision, true);
  assert.equal(foo?.collision_reason, 'Contract mismatch');
});

test('ArbitrageEngine tracks anti-spoof persistence ticks and respects pinning/blacklist', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'ETH/USDT': makeTicker('kucoin', 'ETH/USDT', 2999, 3000, nowMs, 5_000_000),
        'BTC/USDT': makeTicker('kucoin', 'BTC/USDT', 59990, 60000, nowMs, 5_000_000),
      },
      gate: {
        'ETH/USDT': makeTicker('gate', 'ETH/USDT', 3030, 3032, nowMs, 5_000_000),
        'BTC/USDT': makeTicker('gate', 'BTC/USDT', 61200, 61210, nowMs, 5_000_000),
      },
    },
  };

  const engine = new ArbitrageEngine(tickerSource, makeWalletLookup({}));
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  cfg.pinned_ids = ['ETH/USDT|kucoin|gate'];

  // Tick 1 -> L1; ETH pinned above higher-spread BTC
  const r1 = engine.scan(cfg, nowSec);
  assert.equal(r1.opportunities.length, 2);
  assert.equal(r1.opportunities[0].pair, 'ETH/USDT');
  assert.equal(r1.opportunities[0].anti_spoof_score, 'L1');

  // Tick 5 -> L4 (Deep book + >=5 ticks)
  engine.scan(cfg, nowSec + 2);
  engine.scan(cfg, nowSec + 4);
  engine.scan(cfg, nowSec + 6);
  cfg.anti_spoof = 'L4';
  const r5 = engine.scan(cfg, nowSec + 8);
  assert.equal(r5.opportunities.length, 2);
  assert.equal(r5.opportunities[0].anti_spoof_score, 'L4');

  // Blacklisting BTC hides it
  cfg.blacklisted_pairs = ['BTC/USDT'];
  const r6 = engine.scan(cfg, nowSec + 10);
  assert.equal(r6.opportunities.length, 1);
  assert.equal(r6.opportunities[0].pair, 'ETH/USDT');
});

test('AnalyticsStore deduplicates within 5m window and builds 24h summary', () => {
  const store = new AnalyticsStore(300);
  const nowSec = 1_750_000_000;

  const opp = {
    id: 'SOL/USDT|kucoin|gate',
    pair: 'SOL/USDT',
    base: 'SOL',
    quote: 'USDT',
    buy_exchange: 'kucoin',
    buy_exchange_name: 'KuCoin',
    buy_code: 'KCN',
    buy_url: 'https://kucoin.com',
    sell_exchange: 'gate',
    sell_exchange_name: 'Gate.io',
    sell_code: 'GAT',
    sell_url: 'https://gate.io',
    buy_withdraw_status: 'Open',
    buy_deposit_status: 'Open',
    sell_withdraw_status: 'Open',
    sell_deposit_status: 'Open',
    shared_chains: ['SOL'],
    chain_paths: [],
    best_chain: 'SOL',
    transfer_eta_min: 1,
    strict_chain_match: true,
    buy_price: 100,
    sell_price: 102,
    buy_price_trend: 'flat' as const,
    sell_price_trend: 'flat' as const,
    buy_age_sec: 1,
    sell_age_sec: 1,
    gross_pct: 2,
    net_pct: 1.7,
    break_even_pct: 0.3,
    trend: 'flat' as const,
    spread_stability_score: 92,
    spread_stability_label: 'Steady' as const,
    taker_fee_pct: 0.2,
    transfer_fee_usd: 1,
    net_profit_usd: 17,
    book_depth_label: 'Deep' as const,
    depth_level: 'L2' as const,
    buy_liquidity_usd: 10000,
    sell_liquidity_usd: 10000,
    executable_qty_usdt: 10000,
    max_executable_profit_usd: 170,
    target_50_capital_usd: 2941.18,
    target_50_feasible: true,
    target_100_capital_usd: 5882.35,
    target_100_feasible: true,
    cap_50_value: 2941.18,
    cap_100_value: 5882.35,
    est_liquidity_usd: 10000,
    is_collision: false,
    collision_reason: null,
    is_outlier: false,
    outlier_label: null,
    transit_risk: 'low' as const,
    anti_spoof_score: 'L2+' as const,
    first_seen_at: nowSec,
    lifetime_sec: 0,
    best_score: 88,
    best_grade: 'S' as const,
    best_reasons: ['Exec Profit $170', 'Open Wallets + Verified Chain'],
    detected_at: nowSec,
  };

  assert.equal(store.recordOpportunities([opp], nowSec), 1);
  // Duplicate within 300s ignored
  assert.equal(store.recordOpportunities([opp], nowSec + 60), 0);
  // Allowed after 300s
  assert.equal(store.recordOpportunities([opp], nowSec + 305), 1);

  const summary = store.get24hSummary(nowSec + 310);
  assert.equal(summary.total_24h, 2);
  assert.equal(summary.running_hour.total, 2);
  assert.equal(summary.hourly_24h.length, 24);
  assert.equal(summary.exchange_hourly_matrix.length, 2);
  assert.equal(summary.exchange_hourly_matrix[0].total_24h, 2);
});

test('ArbitrageEngine tracks spread stability, transfer ETA, and emits vanished completed history with CSV export', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'SOL/USDT': makeTicker('kucoin', 'SOL/USDT', 99.8, 100.0, nowMs, 2_000_000),
      },
      gate: {
        'SOL/USDT': makeTicker('gate', 'SOL/USDT', 102.0, 102.2, nowMs, 2_000_000),
      },
    },
  };

  const engine = new ArbitrageEngine(tickerSource, makeWalletLookup({}));
  const store = new AnalyticsStore();
  const cfg = createDefaultConfig(['kucoin', 'gate']);

  // Scan 1..4 with steady spread
  const s1 = engine.scan(cfg, nowSec);
  assert.equal(s1.opportunities.length, 1);
  assert.equal(s1.vanished.length, 0);

  engine.scan(cfg, nowSec + 5);
  engine.scan(cfg, nowSec + 10);
  const s4 = engine.scan(cfg, nowSec + 15);
  assert.equal(s4.opportunities[0].spread_stability_label, 'Steady');
  assert.ok(s4.opportunities[0].spread_stability_score >= 80);

  // Now close the spread so the opportunity vanishes
  tickerSource.tickers.gate['SOL/USDT'] = makeTicker('gate', 'SOL/USDT', 99.9, 100.1, (nowSec + 25) * 1000, 2_000_000);
  const s5 = engine.scan(cfg, nowSec + 25);
  assert.equal(s5.opportunities.length, 0);
  assert.equal(s5.vanished.length, 1);
  assert.equal(s5.vanished[0].pair, 'SOL/USDT');
  assert.equal(s5.vanished[0].lifetime_sec, 25);
  assert.equal(s5.vanished[0].samples_count, 4);

  store.recordCompleted(s5.vanished, nowSec + 25);
  const hist = store.getCompletedHistory();
  assert.equal(hist.total_completed, 1);
  assert.equal(hist.avg_lifetime_sec, 25);
  assert.equal(hist.top_repeating_pairs[0].pair, 'SOL/USDT');

  const csv = store.exportCompletedCsv();
  assert.ok(csv.startsWith('Pair,Buy Exchange,Sell Exchange,'));
  assert.ok(csv.includes('SOL/USDT,KuCoin,Gate.io'));
});

test('sanitizeConfig filters unknown exchanges and preserves valid settings including watchlist', () => {
  const valid = new Set(getAllPublicExchangeIds());
  const def = createDefaultConfig(Array.from(valid));
  const sanitized = sanitizeConfig(
    {
      buy_exchanges: ['kucoin', 'binance', 'not_real'],
      sell_exchanges: ['gate', 'okx'],
      feed_mode: 'invalid_mode',
      min_net_pct: 0.5,
      trade_size_usd: 2500,
      watchlist_pairs: ['SOL/USDT', 'ETH/USDT'],
    },
    valid,
    def,
  );
  assert.deepEqual(sanitized.buy_exchanges, ['kucoin']);
  assert.deepEqual(sanitized.sell_exchanges, ['gate']);
  assert.equal(sanitized.feed_mode, 'live');
  assert.equal(sanitized.min_net_pct, 0.5);
  assert.equal(sanitized.trade_size_usd, 2500);
  assert.deepEqual(sanitized.watchlist_pairs, ['SOL/USDT', 'ETH/USDT']);
});

test('ArbitrageEngine detects Cross-Quote (USDT <-> USDC) Bridge opportunities with live FX and optimal capital/slippage', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;

  const tickerSource: TickerSource = {
    tickers: {
      kucoin: {
        'USDC/USDT': makeTicker('kucoin', 'USDC/USDT', 0.9998, 1.0002, nowMs, 50_000_000),
        'SOL/USDC': makeTicker('kucoin', 'SOL/USDC', 99.8, 100.0, nowMs, 2_000_000),
      },
      gate: {
        'SOL/USDT': makeTicker('gate', 'SOL/USDT', 102.5, 102.7, nowMs, 2_000_000),
      },
    },
  };

  const engine = new ArbitrageEngine(tickerSource, makeWalletLookup({}));
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  const { opportunities } = engine.scan(cfg, nowSec);

  const cross = opportunities.find((o) => o.is_cross_quote);
  assert.ok(cross, 'Expected a Cross-Quote (USDC->USDT) opportunity');
  assert.equal(cross.pair, 'SOL/USDC→USDT');
  assert.equal(cross.buy_quote, 'USDC');
  assert.equal(cross.sell_quote, 'USDT');
  assert.equal(cross.buy_exchange, 'kucoin');
  assert.equal(cross.sell_exchange, 'gate');
  assert.ok((cross.optimal_capital_usd ?? 0) > 0);
  assert.ok((cross.optimal_roi_pct ?? 0) > 0);
  assert.equal(cross.total_slippage_pct, 0);
});

test('Multi-Arb Engine detects Triangular, Spot-Futures Basis, Reverse Loops, and BTC/ETH Cross-Quote', () => {
  const nowSec = 1_750_000_000;
  const nowMs = nowSec * 1000;
  const cfg = createDefaultConfig(['kucoin', 'gate']);
  cfg.min_net_pct = 0.1;

  // 1. Triangular: USDT -> BTC (100,000) -> SOL (0.001 BTC = $100) -> USDT ($103) => ~3% gross, ~2.7% net
  const tickers: Record<string, Record<string, TickerData>> = {
    kucoin: {
      'BTC/USDT': makeTicker('kucoin', 'BTC/USDT', 99990, 100000, nowMs, 50_000_000),
      'SOL/BTC': makeTicker('kucoin', 'SOL/BTC', 0.00099, 0.001, nowMs, 500),
      'SOL/USDT': makeTicker('kucoin', 'SOL/USDT', 103.0, 103.2, nowMs, 5_000_000),
      'ADA/USDT': makeTicker('kucoin', 'ADA/USDT', 0.49, 0.50, nowMs, 2_000_000),
    },
    gate: {
      'BTC/USDT': makeTicker('gate', 'BTC/USDT', 99990, 100000, nowMs, 50_000_000),
      'SOL/USDT': makeTicker('gate', 'SOL/USDT', 100.0, 100.2, nowMs, 5_000_000),
      'ADA/USDT': makeTicker('gate', 'ADA/USDT', 0.53, 0.54, nowMs, 2_000_000),
    },
  };

  const tri = scanTriangularArbitrage(tickers, cfg, nowSec);
  assert.ok(tri.length >= 1, 'Expected at least 1 triangular opportunity');
  assert.equal(tri[0].exchange, 'kucoin');
  assert.equal(tri[0].legs.length, 3);
  assert.ok(tri[0].net_pct > 2.0);

  // 2. Spot <-> Futures Basis & Funding
  const futTickers = {
    gate: {
      SOL: {
        exchange: 'gate',
        exchange_name: 'Gate.io',
        base: 'SOL',
        symbol: 'SOL_USDT',
        bid: 101.5,
        ask: 101.6,
        last: 101.55,
        funding_rate_pct: 0.05,
        volume_24h_usd: 10_000_000,
        updated_at: nowSec,
      },
    },
  };
  const sf = scanSpotFuturesArbitrage(tickers, futTickers, cfg, nowSec);
  assert.ok(sf.length >= 1, 'Expected at least 1 Spot-Futures basis opportunity');
  assert.equal(sf[0].same_exchange, true);
  assert.ok(sf[0].est_8h_total_pct > 1.0);

  // 5. Reverse Loops (Gate->KuCoin SOL + KuCoin->Gate ADA)
  const engine = new ArbitrageEngine({ tickers }, makeWalletLookup({}));
  const { opportunities } = engine.scan(cfg, nowSec);
  const loops = scanReverseLoops(opportunities);
  assert.ok(loops.length >= 1, 'Expected at least 1 bidirectional reverse loop');
  assert.ok(loops[0].combined_net_pct > 4.0);

  // 6. BTC / ETH Cross-Quote (KuCoin SOL/BTC @ $100 -> Gate SOL/USDT @ $100 or KuCoin SOL/USDT @ $103)
  tickers.gate['SOL/USDT'] = makeTicker('gate', 'SOL/USDT', 104.0, 104.2, nowMs, 5_000_000);
  const btcCross = scanBtcEthCrossArbitrage(tickers, makeWalletLookup({}), cfg, nowSec);
  assert.ok(btcCross.length >= 1, 'Expected at least 1 BTC/ETH cross-quote opportunity');
  assert.equal(btcCross[0].quote_bridge, 'BTC');
  assert.equal(btcCross[0].direction, 'BTC→USDT');
});

test('AnalyticsStore persists 24h events and completed history across restarts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arbpulse-test-'));
  const filePath = path.join(tmpDir, 'analytics.json');
  const nowSec = Date.now() / 1000;

  try {
    const store1 = new AnalyticsStore(300, filePath);
    store1.recordCompleted(
      [
        {
          id: 'SOL/USDT|kucoin|gate',
          pair: 'SOL/USDT',
          base: 'SOL',
          quote: 'USDT',
          buy_exchange: 'kucoin',
          buy_exchange_name: 'KuCoin',
          sell_exchange: 'gate',
          sell_exchange_name: 'Gate.io',
          best_chain: 'SOL',
          transfer_eta_min: 1,
          first_seen_at: nowSec - 30,
          vanished_at: nowSec,
          lifetime_sec: 30,
          peak_net_pct: 1.5,
          last_net_pct: 0.4,
          peak_exec_profit_usd: 55,
          last_exec_profit_usd: 10,
          peak_executable_qty_usdt: 4000,
          peak_score: 86,
          best_grade: 'S',
          spread_stability_score: 80,
          target_50_met: true,
          target_100_met: false,
          samples_count: 6,
        },
      ],
      nowSec,
    );
    store1.flushToDisk();
    assert.ok(fs.existsSync(filePath), 'Expected analytics.json to be written');

    const store2 = new AnalyticsStore(300, filePath);
    const hist = store2.getCompletedHistory();
    assert.equal(hist.total_completed, 1);
    assert.equal(hist.records[0].pair, 'SOL/USDT');
    assert.equal(hist.records[0].peak_exec_profit_usd, 55);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PublicWalletPoller computes coverage stats and looks up coins with 1000x prefix matching', () => {
  const poller = new PublicWalletPoller(180);
  const nowSec = Date.now() / 1000;
  poller.wallets.kucoin = {
    '1000PEPE': {
      exchange: 'kucoin',
      coin: '1000PEPE',
      deposit_enabled: true,
      withdraw_enabled: true,
      networks: {
        ERC20: {
          network: 'ERC20',
          deposit_enabled: true,
          withdraw_enabled: true,
          withdraw_fee: 100,
          contract_address: '0x6982508145454ce325ddbe47a25d4ec3d2311933',
          confirmations: 12,
        },
      },
      source: 'public_api',
      updated_at: nowSec,
    },
  };

  const cov = poller.getCoverageStats('kucoin');
  assert.equal(cov.coins, 1);
  assert.equal(cov.open_both, 1);
  assert.equal(cov.networks, 1);
  assert.equal(cov.contract_addresses, 1);

  const lookup = poller.lookupCoinAcrossExchanges('PEPE');
  const kRow = lookup.exchanges.find((e) => e.exchange === 'kucoin');
  assert.ok(kRow?.found);
  assert.equal(kRow?.matched_symbol, '1000PEPE');
  assert.equal(kRow?.networks[0].contract_address, '0x6982508145454ce325ddbe47a25d4ec3d2311933');
});
