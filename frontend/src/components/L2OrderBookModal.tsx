import React, { useEffect, useState } from 'react';
import { ArrowLeft, X, RefreshCw, BookOpen } from 'lucide-react';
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

export const L2OrderBookModal: React.FC<Props> = ({ opportunity, onClose }) => {
  const [buyOb, setBuyOb] = useState<OrderBookRes | null>(null);
  const [sellOb, setSellOb] = useState<OrderBookRes | null>(null);
  const [loading, setLoading] = useState(false);

  const loadBooks = async () => {
    if (!opportunity) return;
    setLoading(true);
    try {
      const [bRes, sRes] = await Promise.all([
        fetch(`/api/orderbook/${opportunity.buy_exchange}/${opportunity.base}/${opportunity.quote}`).then(r => r.json()),
        fetch(`/api/orderbook/${opportunity.sell_exchange}/${opportunity.base}/${opportunity.quote}`).then(r => r.json()),
      ]);
      setBuyOb(bRes);
      setSellOb(sRes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (opportunity) loadBooks();
  }, [opportunity?.id]);

  useEffect(() => {
    if (!opportunity) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opportunity, onClose]);

  if (!opportunity) return null;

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
              <div className="text-[10px] text-slate-500">Executable USDT</div>
              <div className="font-bold text-sky-300">
                ${(opportunity.executable_qty_usdt ?? 0).toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500">$50 / $100 Target</div>
              <div className="text-[11px]">
                <span className={opportunity.target_50_feasible ? 'text-emerald-400' : 'text-amber-400'}>
                  ${(opportunity.target_50_capital_usd ?? 0).toFixed(0)}
                </span>
                <span className="text-slate-600"> / </span>
                <span className={opportunity.target_100_feasible ? 'text-cyan-400' : 'text-amber-400'}>
                  ${(opportunity.target_100_capital_usd ?? 0).toFixed(0)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 p-4 sm:p-5 md:grid-cols-2">
            {/* Buy Exchange Asks */}
            <div className="rounded-lg border border-emerald-500/25 bg-[#0b101b] p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-400">
                  BUY ASKS — {opportunity.buy_exchange_name || opportunity.buy_exchange.toUpperCase()}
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
                  SELL BIDS — {opportunity.sell_exchange_name || opportunity.sell_exchange.toUpperCase()}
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
