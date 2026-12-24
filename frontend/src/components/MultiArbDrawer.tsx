import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ExternalLink,
  GitBranch,
  Layers,
  RefreshCw,
  Repeat,
  Search,
  TrendingUp,
} from 'lucide-react';

interface TriangularLeg {
  step: number;
  action: 'BUY' | 'SELL';
  symbol: string;
  price: number;
  url: string;
}

interface TriangularOpportunity {
  id: string;
  exchange: string;
  exchange_name: string;
  exchange_code: string;
  path_label: string;
  gross_pct: number;
  taker_fee_total_pct: number;
  net_pct: number;
  est_profit_usd: number;
  min_leg_volume_24h: number;
  legs: TriangularLeg[];
}

interface SpotFuturesOpportunity {
  id: string;
  base: string;
  pair: string;
  same_exchange: boolean;
  spot_exchange: string;
  spot_exchange_name: string;
  spot_ask: number;
  spot_url: string;
  futures_exchange: string;
  futures_exchange_name: string;
  futures_bid: number;
  futures_symbol: string;
  basis_pct: number;
  net_basis_pct: number;
  funding_rate_8h_pct: number;
  funding_apr_pct: number;
  est_8h_total_pct: number;
  est_profit_usd: number;
  futures_volume_24h_usd: number;
  strategy: string;
}

interface ReverseLoopOpportunity {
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

interface BtcEthCrossOpportunity {
  id: string;
  base: string;
  quote_bridge: 'BTC' | 'ETH';
  direction: string;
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
}

interface MultiArbResponse {
  updated_at: number;
  counts: {
    triangular: number;
    spot_futures: number;
    reverse_loops: number;
    btc_eth_cross: number;
    total: number;
  };
  triangular: TriangularOpportunity[];
  spot_futures: SpotFuturesOpportunity[];
  reverse_loops: ReverseLoopOpportunity[];
  btc_eth_cross: BtcEthCrossOpportunity[];
}

type StrategyTab = 'triangular' | 'spot_futures' | 'reverse_loops' | 'btc_eth_cross';

function fmtPx(p: number): string {
  if (p >= 1000) return p.toFixed(2);
  if (p >= 1) return p.toFixed(4);
  if (p >= 0.01) return p.toFixed(5);
  return p.toFixed(7);
}

export const MultiArbDrawer: React.FC = () => {
  const [tab, setTab] = useState<StrategyTab>('triangular');
  const [data, setData] = useState<MultiArbResponse | null>(null);
  const [query, setQuery] = useState('');
  const [sameExOnly, setSameExOnly] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/multi-arb');
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  const q = query.trim().toUpperCase();

  const filteredTri = useMemo(() => {
    const list = data?.triangular ?? [];
    if (!q) return list.slice(0, 50);
    return list
      .filter(
        (x) =>
          x.path_label.toUpperCase().includes(q) ||
          x.exchange_name.toUpperCase().includes(q),
      )
      .slice(0, 50);
  }, [data, q]);

  const filteredSF = useMemo(() => {
    let list = data?.spot_futures ?? [];
    if (sameExOnly) list = list.filter((x) => x.same_exchange);
    if (!q) return list.slice(0, 50);
    return list
      .filter(
        (x) =>
          x.base.toUpperCase().includes(q) ||
          x.spot_exchange_name.toUpperCase().includes(q) ||
          x.futures_exchange_name.toUpperCase().includes(q),
      )
      .slice(0, 50);
  }, [data, q, sameExOnly]);

  const filteredLoops = useMemo(() => {
    const list = data?.reverse_loops ?? [];
    if (!q) return list.slice(0, 50);
    return list
      .filter(
        (x) =>
          x.exchange_a_name.toUpperCase().includes(q) ||
          x.exchange_b_name.toUpperCase().includes(q) ||
          x.leg1_pair.toUpperCase().includes(q) ||
          x.leg2_pair.toUpperCase().includes(q),
      )
      .slice(0, 50);
  }, [data, q]);

  const filteredCross = useMemo(() => {
    const list = data?.btc_eth_cross ?? [];
    if (!q) return list.slice(0, 50);
    return list
      .filter(
        (x) =>
          x.base.toUpperCase().includes(q) ||
          x.quote_bridge.includes(q) ||
          x.buy_exchange_name.toUpperCase().includes(q) ||
          x.sell_exchange_name.toUpperCase().includes(q),
      )
      .slice(0, 50);
  }, [data, q]);

  return (
    <div className="space-y-4">
      {/* Header & Strategy Tab Switcher */}
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                Multi-Strategy Arbitrage Hub (Phase 1 — 100% No-API)
              </h2>
              <p className="text-[11px] text-slate-400">
                Triangular (0-Transfer) · Spot↔Futures Basis &amp; Funding · Reverse Round-Trip Loops · BTC/ETH Cross-Quote
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-48">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search coin / exchange..."
                className="w-full rounded-lg border border-slate-700 bg-[#0b101b] py-1.5 pl-8 pr-3 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <button
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0b101b] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* 4 Strategy Tabs */}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => setTab('triangular')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              tab === 'triangular'
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            1. Triangular (0-Transfer)
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
              {data?.counts.triangular ?? 0}
            </span>
          </button>

          <button
            onClick={() => setTab('spot_futures')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              tab === 'spot_futures'
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            2. Spot ↔ Futures &amp; Funding
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              {data?.counts.spot_futures ?? 0}
            </span>
          </button>

          <button
            onClick={() => setTab('reverse_loops')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              tab === 'reverse_loops'
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            5. Reverse Loops (Round-Trip)
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
              {data?.counts.reverse_loops ?? 0}
            </span>
          </button>

          <button
            onClick={() => setTab('btc_eth_cross')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
              tab === 'btc_eth_cross'
                ? 'border-purple-500/50 bg-purple-500/15 text-purple-300'
                : 'border-slate-800 bg-[#0b101b] text-slate-400 hover:text-white'
            }`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            6. BTC / ETH Cross-Quote
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">
              {data?.counts.btc_eth_cross ?? 0}
            </span>
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: TRIANGULAR (0-TRANSFER) ==================== */}
      {tab === 'triangular' && (
        <section className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden shadow-lg">
          <div className="border-b border-slate-800 bg-[#0b101b] px-4 py-2.5 text-xs text-slate-300">
            <strong className="text-emerald-400">Zero Transfer Risk:</strong> 3-leg spot cycles executed inside a single exchange (3× taker fees deducted).
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] uppercase text-slate-400">
                  <th className="px-3 py-2.5 text-left">Exchange</th>
                  <th className="px-3 py-2.5 text-left">3-Leg Cycle Path</th>
                  <th className="px-3 py-2.5 text-left">Execution Steps</th>
                  <th className="px-3 py-2.5 text-right">Net % / Gr</th>
                  <th className="px-3 py-2.5 text-right">Est Profit</th>
                  <th className="px-3 py-2.5 text-right">Min Leg 24h Vol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredTri.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Scanning all active exchanges for profitable 3-leg triangular cycles...
                    </td>
                  </tr>
                ) : (
                  filteredTri.map((opp) => (
                    <tr key={opp.id} className="hover:bg-[#141e30]">
                      <td className="px-3 py-3 font-semibold text-white whitespace-nowrap">
                        {opp.exchange_name}
                      </td>
                      <td className="px-3 py-3 font-bold text-emerald-300 whitespace-nowrap">
                        {opp.path_label}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {opp.legs.map((leg) => (
                            <a
                              key={leg.step}
                              href={leg.url}
                              target="_blank"
                              rel="noreferrer"
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] ${
                                leg.action === 'BUY'
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                              }`}
                            >
                              {leg.step}. {leg.action} {leg.symbol} @ {fmtPx(leg.price)}
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-sm font-bold text-emerald-400">+{opp.net_pct.toFixed(3)}%</div>
                        <div className="text-[10px] text-slate-400">
                          +{opp.gross_pct.toFixed(2)}% gr · -{opp.taker_fee_total_pct.toFixed(2)}% fee
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-cyan-300 whitespace-nowrap">
                        +${opp.est_profit_usd.toFixed(2)}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300 whitespace-nowrap">
                        ${opp.min_leg_volume_24h.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== TAB 2: SPOT <-> FUTURES & FUNDING ==================== */}
      {tab === 'spot_futures' && (
        <section className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0b101b] px-4 py-2.5 text-xs text-slate-300">
            <div>
              <strong className="text-cyan-400">Delta-Neutral Cash &amp; Carry:</strong> Buy Spot + Short Perpetual Futures to capture Basis Spread + 8h Funding Fee.
            </div>
            <label className="flex cursor-pointer items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={sameExOnly}
                onChange={(e) => setSameExOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-cyan-400"
              />
              <span className="text-cyan-300">Same-Exchange Only (0 Transfer)</span>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] uppercase text-slate-400">
                  <th className="px-3 py-2.5 text-left">Coin</th>
                  <th className="px-3 py-2.5 text-left">Buy Spot → Short Perp</th>
                  <th className="px-3 py-2.5 text-right">Spot Ask / Perp Bid</th>
                  <th className="px-3 py-2.5 text-right">Net Basis %</th>
                  <th className="px-3 py-2.5 text-right">8h Funding / APR</th>
                  <th className="px-3 py-2.5 text-right">Est 8h Total</th>
                  <th className="px-3 py-2.5 text-right">Perp 24h Vol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredSF.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      Loading live perpetual futures &amp; funding rates from Gate.io, Bitget, KuCoin &amp; WhiteBIT...
                    </td>
                  </tr>
                ) : (
                  filteredSF.map((opp) => (
                    <tr key={opp.id} className="hover:bg-[#141e30]">
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-bold text-white">{opp.base}</div>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            opp.same_exchange
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {opp.same_exchange ? 'Same-Ex' : 'Cross-Ex'}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <a
                          href={opp.spot_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                        >
                          SPOT {opp.spot_exchange_name}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                        <span className="mx-1.5 text-slate-500">+</span>
                        <span className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300">
                          SHORT {opp.futures_exchange_name}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-emerald-300">S: {fmtPx(opp.spot_ask)}</div>
                        <div className="text-rose-300">F: {fmtPx(opp.futures_bid)}</div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <span className={opp.net_basis_pct >= 0 ? 'font-bold text-emerald-400' : 'text-amber-300'}>
                          {opp.net_basis_pct >= 0 ? '+' : ''}{opp.net_basis_pct.toFixed(3)}%
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className={opp.funding_rate_8h_pct >= 0 ? 'font-bold text-cyan-300' : 'text-rose-400'}>
                          {opp.funding_rate_8h_pct >= 0 ? '+' : ''}{opp.funding_rate_8h_pct.toFixed(4)}%
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {opp.funding_apr_pct >= 0 ? '+' : ''}{opp.funding_apr_pct}% APR
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-sm font-bold text-emerald-400">+{opp.est_8h_total_pct.toFixed(3)}%</div>
                        <div className="text-[10px] text-cyan-300">+${opp.est_profit_usd.toFixed(2)}</div>
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300 whitespace-nowrap">
                        ${opp.futures_volume_24h_usd.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== TAB 5: REVERSE LOOPS (ROUND-TRIP) ==================== */}
      {tab === 'reverse_loops' && (
        <section className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden shadow-lg">
          <div className="border-b border-slate-800 bg-[#0b101b] px-4 py-2.5 text-xs text-slate-300">
            <strong className="text-amber-400">Zero Rebalancing Double-Profit Loops:</strong> Send Coin X from Exchange A → B while simultaneously sending Coin Y from B → A.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] uppercase text-slate-400">
                  <th className="px-3 py-2.5 text-left">Exchange Pair</th>
                  <th className="px-3 py-2.5 text-left">Leg 1 (A → B)</th>
                  <th className="px-3 py-2.5 text-left">Leg 2 (B → A)</th>
                  <th className="px-3 py-2.5 text-right">Combined Net %</th>
                  <th className="px-3 py-2.5 text-right">Combined Exec $</th>
                  <th className="px-3 py-2.5 text-right">Parallel ETA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredLoops.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Waiting for paired bidirectional opportunities between active exchanges...
                    </td>
                  </tr>
                ) : (
                  filteredLoops.map((loop) => (
                    <tr key={loop.id} className="hover:bg-[#141e30]">
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-bold text-white">
                          {loop.exchange_a_name} ↔ {loop.exchange_b_name}
                        </div>
                        <span
                          className={`text-[10px] ${
                            loop.both_wallets_open ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {loop.both_wallets_open ? '✓ All 4 Wallets Open' : 'Check Wallets'}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <a
                            href={loop.leg1_buy_url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-bold text-emerald-300 hover:underline"
                          >
                            {loop.leg1_pair}
                          </a>
                          <span className="text-emerald-400">+{loop.leg1_net_pct.toFixed(2)}%</span>
                          {loop.leg1_chain && (
                            <span className="rounded bg-slate-800 px-1 text-[10px] text-slate-300">
                              {loop.leg1_chain}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Exec +${loop.leg1_exec_profit_usd.toFixed(2)}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <a
                            href={loop.leg2_buy_url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-bold text-cyan-300 hover:underline"
                          >
                            {loop.leg2_pair}
                          </a>
                          <span className="text-cyan-400">+{loop.leg2_net_pct.toFixed(2)}%</span>
                          {loop.leg2_chain && (
                            <span className="rounded bg-slate-800 px-1 text-[10px] text-slate-300">
                              {loop.leg2_chain}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Exec +${loop.leg2_exec_profit_usd.toFixed(2)}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-sm font-bold text-amber-300">+{loop.combined_net_pct.toFixed(2)}%</div>
                        <div className="text-[10px] text-slate-400">+${loop.combined_profit_usd.toFixed(2)}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-emerald-400 whitespace-nowrap">
                        +${loop.combined_exec_profit_usd.toFixed(2)}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300 whitespace-nowrap">
                        {loop.parallel_eta_min !== null ? `~${loop.parallel_eta_min}m` : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== TAB 6: BTC / ETH CROSS-QUOTE ==================== */}
      {tab === 'btc_eth_cross' && (
        <section className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden shadow-lg">
          <div className="border-b border-slate-800 bg-[#0b101b] px-4 py-2.5 text-xs text-slate-300">
            <strong className="text-purple-400">Low-Competition BTC/ETH Cross-Quote:</strong> Buy on <code className="text-purple-300">ALT/BTC</code> or <code className="text-purple-300">ALT/ETH</code> and sell on <code className="text-emerald-300">ALT/USDT</code> (or vice-versa) across exchanges using live BTC/ETH FX conversion.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] uppercase text-slate-400">
                  <th className="px-3 py-2.5 text-left">Coin / Route</th>
                  <th className="px-3 py-2.5 text-left">Buy Leg → Sell Leg</th>
                  <th className="px-3 py-2.5 text-right">USD Equiv (B / S)</th>
                  <th className="px-3 py-2.5 text-right">Net % / Gr</th>
                  <th className="px-3 py-2.5 text-right">Est Profit</th>
                  <th className="px-3 py-2.5 text-right">Chain / ETA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredCross.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      Scanning BTC &amp; ETH quote markets across active exchanges...
                    </td>
                  </tr>
                ) : (
                  filteredCross.map((opp) => (
                    <tr key={opp.id} className="hover:bg-[#141e30]">
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-bold text-white">{opp.base}</div>
                        <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-300">
                          {opp.direction}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <a
                          href={opp.buy_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                        >
                          BUY {opp.buy_exchange_name} ({opp.buy_symbol})
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                        <span className="mx-1.5 text-slate-500">→</span>
                        <a
                          href={opp.sell_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-500/20"
                        >
                          SELL {opp.sell_exchange_name} ({opp.sell_symbol})
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-emerald-300">B: ${fmtPx(opp.buy_price_usd)}</div>
                        <div className="text-rose-300">S: ${fmtPx(opp.sell_price_usd)}</div>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <div className="text-sm font-bold text-emerald-400">+{opp.net_pct.toFixed(3)}%</div>
                        <div className="text-[10px] text-slate-400">+{opp.gross_pct.toFixed(2)}% gr</div>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-cyan-300 whitespace-nowrap">
                        +${opp.est_profit_usd.toFixed(2)}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        {opp.best_chain ? (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            {opp.best_chain}
                            {opp.transfer_eta_min !== null && ` · ~${opp.transfer_eta_min}m`}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">
                            W:{opp.buy_withdraw_status} · D:{opp.sell_deposit_status}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
