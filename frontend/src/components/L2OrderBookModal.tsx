import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Calculator, RefreshCw, X } from 'lucide-react';
import { ArbitrageOpportunity } from '../types';

interface Props {
  opportunity: ArbitrageOpportunity | null;
  onClose: () => void;
}

interface OrderBookRes {
  exchange: string;
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
  source?: string;
  error?: string;
}

function simulateCustomCapital(
  asks: [number, number][],
  bids: [number, number][],
  capitalUsd: number,
  takerFeePct: number,
  transferFeeUsd: number,
) {
  if (asks.length === 0 || bids.length === 0 || capitalUsd <= 0) {
    return null;
  }
  const halfFee = (takerFeePct / 100) / 2;
  const bestAsk = asks[0][0];
  const bestBid = bids[0][0];

  // Fill buy side up to capitalUsd
  let remUsd = capitalUsd;
  let baseBought = 0;
  let buyRawUsd = 0;
  for (const [px, qty] of asks) {
    if (remUsd <= 0 || px <= 0 || qty <= 0) break;
    const maxUsdHere = px * qty * (1 + halfFee);
    const spend = Math.min(remUsd, maxUsdHere);
    const baseSlice = spend / (px * (1 + halfFee));
    baseBought += baseSlice;
    buyRawUsd += baseSlice * px;
    remUsd -= spend;
  }

  // Sell baseBought into sell bids
  let remBase = baseBought;
  let sellRawUsd = 0;
  let sellNetUsd = 0;
  for (const [px, qty] of bids) {
    if (remBase <= 0 || px <= 0 || qty <= 0) break;
    const take = Math.min(remBase, qty);
    sellRawUsd += take * px;
    sellNetUsd += take * px * (1 - halfFee);
    remBase -= take;
  }

  const filledCapitalUsd = capitalUsd - remUsd;
  const baseSold = baseBought - remBase;
  const fillRatio = baseBought > 0 ? baseSold / baseBought : 0;
  const effectiveCost = filledCapitalUsd * fillRatio;
  const netProfitUsd = sellNetUsd - effectiveCost - transferFeeUsd;
  const roiPct = effectiveCost > 0 ? (netProfitUsd / effectiveCost) * 100 : 0;
  const vwapBuy = baseBought > 0 ? buyRawUsd / baseBought : bestAsk;
  const vwapSell = baseSold > 0 ? sellRawUsd / baseSold : bestBid;
  const buySlipPct = bestAsk > 0 ? Math.max(0, ((vwapBuy - bestAsk) / bestAsk) * 100) : 0;
  const sellSlipPct = bestBid > 0 ? Math.max(0, ((bestBid - vwapSell) / bestBid) * 100) : 0;

  return {
    effectiveCost,
    netProfitUsd,
    roiPct,
    vwapBuy,
    vwapSell,
    buySlipPct,
    sellSlipPct,
    totalSlipPct: buySlipPct + sellSlipPct,
    unfilled: remUsd > 1 || remBase > 1e-8,
  };
}

export const L2OrderBookModal: React.FC<Props> = ({ opportunity, onClose }) => {
  const [buyOb, setBuyOb] = useState<OrderBookRes | null>(null);
  const [sellOb, setSellOb] = useState<OrderBookRes | null>(null);
  const [loading, setLoading] = useState(false);
  const [simCapital, setSimCapital] = useState<number>(1000);

  const buyQuote = opportunity?.buy_quote || opportunity?.quote || 'USDT';
  const sellQuote = opportunity?.sell_quote || opportunity?.quote || 'USDT';

  const loadBooks = async () => {
    if (!opportunity) return;
    setLoading(true);
    try {
      const [bRes, sRes] = await Promise.all([
        fetch(`/api/orderbook/${opportunity.buy_exchange}/${opportunity.base}/${buyQuote}`).then((r) => r.json()),
        fetch(`/api/orderbook/${opportunity.sell_exchange}/${opportunity.base}/${sellQuote}`).then((r) => r.json()),
      ]);
      setBuyOb(bRes);
      setSellOb(sRes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (opportunity) {
      const opt = opportunity.optimal_capital_usd ?? opportunity.executable_qty_usdt ?? 1000;
      setSimCapital(Math.max(50, Math.min(10000, Math.round(opt > 0 ? opt : 1000))));
      loadBooks();
    }
  }, [opportunity?.id]);

  useEffect(() => {
    if (!opportunity) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opportunity, onClose]);

  const customSim = useMemo(() => {
    if (!opportunity || !buyOb?.asks?.length || !sellOb?.bids?.length) return null;
    return simulateCustomCapital(
      buyOb.asks,
      sellOb.bids,
      simCapital,
      opportunity.taker_fee_pct,
      opportunity.transfer_fee_usd,
    );
  }, [opportunity, buyOb, sellOb, simCapital]);

  if (!opportunity) return null;

  const optimalCap = opportunity.optimal_capital_usd ?? opportunity.executable_qty_usdt ?? 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#0f1623] shadow-2xl"
      >
        {/* Sticky Header — always visible on mobile */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#0f1623] px-3 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={onClose}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <BookOpen className="hidden h-4 w-4 shrink-0 text-emerald-400 sm:block" />
            <h3 className="truncate text-xs font-semibold text-white sm:text-sm">
              L2 — {opportunity.pair}
            </h3>
            <span className="shrink-0 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono text-emerald-400">
              +{opportunity.net_pct.toFixed(2)}%
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={loadBooks}
              className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 flex items-center gap-1"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              onClick={onClose}
              aria-label="Close L2 Order Book"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Inner Content */}
        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-2 gap-2.5 border-b border-slate-800 bg-[#0b101b] px-4 py-3 font-mono text-xs sm:grid-cols-5 sm:px-5">
            <div>
              <div className="text-[10px] text-slate-500">Depth Level</div>
              <div className="font-bold text-purple-300">
                {opportunity.depth_level || 'L1'}
                {opportunity.l3_orders_count ? ` (${opportunity.l3_orders_count} ord)` : ''}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Buy Liquidity</div>
              <div className="font-semibold text-emerald-400">
                ${(opportunity.buy_liquidity_usd ?? 0).toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Sell Liquidity</div>
              <div className="font-semibold text-rose-400">
                ${(opportunity.sell_liquidity_usd ?? 0).toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Optimal Capital</div>
              <div className="font-bold text-cyan-300">
                ${optimalCap.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Book Slippage</div>
              <div className="font-semibold text-amber-300">
                {(opportunity.total_slippage_pct ?? 0).toFixed(2)}%
              </div>
            </div>
          </div>

          {/* Interactive Optimal Trade Size & Slippage Calculator */}
          <div className="border-b border-slate-800 bg-[#111827] px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                <Calculator className="h-3.5 w-3.5" />
                Live Slippage &amp; Optimal Trade Size Calculator
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[11px]">
                {[250, 500, 1000, 2500].map((amt) => (
                  <button
                    key={amt}
                    onClick={() => setSimCapital(amt)}
                    className={`rounded px-2 py-0.5 border ${
                      simCapital === amt
                        ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    ${amt}
                  </button>
                ))}
                {optimalCap > 0 && (
                  <button
                    onClick={() => setSimCapital(Math.max(50, Math.round(optimalCap)))}
                    className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/25"
                  >
                    Opt ${Math.round(optimalCap)}
                  </button>
                )}
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-3">
              <input
                type="range"
                min={50}
                max={Math.max(5000, Math.round(optimalCap * 2))}
                step={50}
                value={simCapital}
                onChange={(e) => setSimCapital(Number(e.target.value))}
                className="flex-1 accent-cyan-400"
              />
              <div className="flex items-center gap-1 font-mono text-xs">
                <span className="text-slate-400">$</span>
                <input
                  type="number"
                  min={10}
                  step={50}
                  value={simCapital}
                  onChange={(e) => setSimCapital(Math.max(10, Number(e.target.value) || 100))}
                  className="w-24 rounded border border-slate-700 bg-[#0b101b] px-2 py-1 text-right text-white"
                />
              </div>
            </div>

            {customSim && (
              <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-[#0b101b] p-2.5 font-mono text-[11px] sm:grid-cols-4">
                <div>
                  <div className="text-[10px] text-slate-500">Est. Net Profit</div>
                  <div className={`text-sm font-bold ${customSim.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {customSim.netProfitUsd >= 0 ? '+' : ''}${customSim.netProfitUsd.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Net ROI</div>
                  <div className={`font-semibold ${customSim.roiPct >= 0 ? 'text-cyan-300' : 'text-rose-400'}`}>
                    {customSim.roiPct >= 0 ? '+' : ''}{customSim.roiPct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Total Slippage</div>
                  <div className="font-semibold text-amber-300">
                    {customSim.totalSlipPct.toFixed(3)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-500">Fillable Capital</div>
                  <div className="font-semibold text-slate-200">
                    ${customSim.effectiveCost.toFixed(0)}
                    {customSim.unfilled && <span className="ml-1 text-[10px] text-amber-400">(Partial)</span>}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 p-4 sm:p-5 md:grid-cols-2">
            {/* Buy Exchange Asks */}
            <div className="rounded-lg border border-emerald-500/25 bg-[#0b101b] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-400">
                  BUY ASKS — {opportunity.buy_exchange_name || opportunity.buy_exchange.toUpperCase()} ({buyQuote})
                </span>
                <span className="text-slate-500">{buyOb?.source || 'loading...'}</span>
              </div>
              {buyOb?.error ? (
                <p className="text-xs text-rose-400">{buyOb.error}</p>
              ) : (
                <table className="w-full font-mono text-xs">
                  <thead className="text-slate-500">
                    <tr>
                      <th className="py-1 text-left">Ask Price</th>
                      <th className="py-1 text-right">Qty ({opportunity.base})</th>
                      <th className="py-1 text-right">USD Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {(buyOb?.asks || []).slice(0, 10).map(([px, qty], idx) => (
                      <tr key={idx}>
                        <td className="py-1 text-emerald-300">{px}</td>
                        <td className="py-1 text-right text-slate-300">{qty.toFixed(4)}</td>
                        <td className="py-1 text-right text-slate-400">${(px * qty).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Sell Exchange Bids */}
            <div className="rounded-lg border border-rose-500/25 bg-[#0b101b] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-rose-400">
                  SELL BIDS — {opportunity.sell_exchange_name || opportunity.sell_exchange.toUpperCase()} ({sellQuote})
                </span>
                <span className="text-slate-500">{sellOb?.source || 'loading...'}</span>
              </div>
              {sellOb?.error ? (
                <p className="text-xs text-rose-400">{sellOb.error}</p>
              ) : (
                <table className="w-full font-mono text-xs">
                  <thead className="text-slate-500">
                    <tr>
                      <th className="py-1 text-left">Bid Price</th>
                      <th className="py-1 text-right">Qty ({opportunity.base})</th>
                      <th className="py-1 text-right">USD Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {(sellOb?.bids || []).slice(0, 10).map(([px, qty], idx) => (
                      <tr key={idx}>
                        <td className="py-1 text-rose-300">{px}</td>
                        <td className="py-1 text-right text-slate-300">{qty.toFixed(4)}</td>
                        <td className="py-1 text-right text-slate-400">${(px * qty).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Bottom Footer — easy thumb reach on mobile */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-800 bg-[#0b101b] px-4 py-2.5">
          <button
            onClick={onClose}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 sm:w-auto"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Scanner
          </button>
        </div>
      </div>
    </div>
  );
};
