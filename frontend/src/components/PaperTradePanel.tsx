import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FlaskConical,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ArbitrageOpportunity } from '../types';

export interface PaperTrade {
  uid: string;
  oppId: string;
  pair: string;
  base: string;
  buyQuote: string;
  sellQuote: string;
  buyExchange: string;
  buyExchangeName: string;
  sellExchange: string;
  sellExchangeName: string;
  chain: string | null;
  capitalUsd: number;
  entryBuyPrice: number;
  expectedSellPrice: number;
  expectedNetProfitUsd: number;
  takerFeePct: number;
  transferFeeUsd: number;
  startedAtMs: number;
  transitSec: number;
  status: 'in_transit' | 'settled';
  currentSellPrice: number;
  settledSellPrice?: number;
  settledAtMs?: number;
  realizedProfitUsd?: number;
  realizedRoiPct?: number;
}

const STORAGE_KEY = 'arbpulse_paper_trades_v1';

export function loadPaperTrades(): PaperTrade[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePaperTrades(trades: PaperTrade[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trades.slice(0, 100)));
  } catch {
    // ignore storage errors
  }
}

function computeNetProfit(
  capitalUsd: number,
  buyPrice: number,
  sellPrice: number,
  takerFeePct: number,
  transferFeeUsd: number,
): { profitUsd: number; roiPct: number } {
  if (buyPrice <= 0 || sellPrice <= 0 || capitalUsd <= 0) {
    return { profitUsd: 0, roiPct: 0 };
  }
  const grossReturn = capitalUsd * (sellPrice / buyPrice);
  const feeUsd = capitalUsd * (takerFeePct / 100);
  const profitUsd = Math.round((grossReturn - capitalUsd - feeUsd - transferFeeUsd) * 100) / 100;
  const roiPct = Math.round((profitUsd / capitalUsd) * 10000) / 100;
  return { profitUsd, roiPct };
}

interface Props {
  trades: PaperTrade[];
  opportunities: ArbitrageOpportunity[];
  onUpdateTrades: React.Dispatch<React.SetStateAction<PaperTrade[]>>;
}

export const PaperTradePanel: React.FC<Props> = ({ trades, opportunities, onUpdateTrades }) => {
  const [expanded, setExpanded] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const oppMap = useMemo(() => {
    const m = new Map<string, ArbitrageOpportunity>();
    for (const o of opportunities) m.set(o.id, o);
    return m;
  }, [opportunities]);

  // Tick every second while there are active in-transit trades
  const activeCount = useMemo(
    () => trades.filter((t) => t.status === 'in_transit').length,
    [trades],
  );

  useEffect(() => {
    if (activeCount === 0) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeCount]);

  // Update live floating sell prices from WS feed
  useEffect(() => {
    if (activeCount === 0) return;
    onUpdateTrades((prev) => {
      let changed = false;
      const next = prev.map((t) => {
        if (t.status !== 'in_transit') return t;
        const live = oppMap.get(t.oppId);
        if (live && live.sell_price > 0 && live.sell_price !== t.currentSellPrice) {
          changed = true;
          return { ...t, currentSellPrice: live.sell_price };
        }
        return t;
      });
      return changed ? next : prev;
    });
  }, [oppMap, activeCount, onUpdateTrades]);

  const settleTrade = async (trade: PaperTrade) => {
    let finalSell = oppMap.get(trade.oppId)?.sell_price ?? trade.currentSellPrice;

    // Fetch live real-world best bid on sell exchange if opportunity vanished from scanner
    if (!oppMap.has(trade.oppId)) {
      try {
        const res = await fetch(
          `/api/orderbook/${trade.sellExchange}/${trade.base}/${trade.sellQuote}`,
        );
        if (res.ok) {
          const ob = await res.json();
          if (Array.isArray(ob.bids) && ob.bids.length > 0 && ob.bids[0][0] > 0) {
            finalSell = ob.bids[0][0];
          }
        }
      } catch {
        // fallback to last known sell price
      }
    }

    const { profitUsd, roiPct } = computeNetProfit(
      trade.capitalUsd,
      trade.entryBuyPrice,
      finalSell,
      trade.takerFeePct,
      trade.transferFeeUsd,
    );

    onUpdateTrades((prev) => {
      const updated = prev.map((t) =>
        t.uid === trade.uid && t.status === 'in_transit'
          ? {
              ...t,
              status: 'settled' as const,
              currentSellPrice: finalSell,
              settledSellPrice: finalSell,
              settledAtMs: Date.now(),
              realizedProfitUsd: profitUsd,
              realizedRoiPct: roiPct,
            }
          : t,
      );
      savePaperTrades(updated);
      return updated;
    });
  };

  // Auto-settle any in-transit trade whose countdown finished
  useEffect(() => {
    for (const t of trades) {
      if (t.status === 'in_transit') {
        const elapsedSec = (nowMs - t.startedAtMs) / 1000;
        if (elapsedSec >= t.transitSec) {
          settleTrade(t);
        }
      }
    }
  }, [nowMs, trades]);

  if (trades.length === 0) return null;

  const settled = trades.filter((t) => t.status === 'settled');
  const wins = settled.filter((t) => (t.realizedProfitUsd ?? 0) > 0).length;
  const winRate = settled.length > 0 ? Math.round((wins / settled.length) * 100) : 0;
  const totalPnl = settled.reduce((acc, t) => acc + (t.realizedProfitUsd ?? 0), 0);

  return (
    <section className="rounded-xl border border-purple-500/35 bg-[#0f1623] shadow-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#12192b] px-4 py-2.5">
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-xs font-bold text-purple-300 hover:text-purple-200"
        >
          <FlaskConical className="h-4 w-4 text-purple-400" />
          Live Paper-Trade Transit Reality Simulator
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
          <span className="text-slate-400">
            In-Transit: <strong className="text-amber-300">{activeCount}</strong>
          </span>
          <span className="text-slate-400">
            Settled: <strong className="text-white">{settled.length}</strong>
          </span>
          <span className="text-slate-400">
            Win Rate: <strong className="text-emerald-400">{winRate}%</strong>
          </span>
          <span className="text-slate-400">
            Total P&amp;L:{' '}
            <strong className={totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {totalPnl >= 0 ? '+' : ''}${totalPnl.toFixed(2)}
            </strong>
          </span>
          <button
            onClick={() => {
              onUpdateTrades([]);
              savePaperTrades([]);
            }}
            title="Clear paper trade history"
            className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </button>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-slate-800/70">
          {trades.slice(0, 12).map((t) => {
            const elapsed = Math.max(0, Math.floor((nowMs - t.startedAtMs) / 1000));
            const remaining = Math.max(0, t.transitSec - elapsed);
            const pctDone = Math.min(100, Math.round((elapsed / Math.max(1, t.transitSec)) * 100));
            const liveCalc = computeNetProfit(
              t.capitalUsd,
              t.entryBuyPrice,
              t.currentSellPrice,
              t.takerFeePct,
              t.transferFeeUsd,
            );
            const pnl = t.status === 'settled' ? (t.realizedProfitUsd ?? 0) : liveCalc.profitUsd;
            const roi = t.status === 'settled' ? (t.realizedRoiPct ?? 0) : liveCalc.roiPct;

            return (
              <div
                key={t.uid}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 font-mono text-xs hover:bg-[#141e30]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {t.status === 'in_transit' ? (
                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      <Clock className="h-3 w-3 animate-spin" />
                      IN TRANSIT · {remaining}s
                    </span>
                  ) : pnl >= 0 ? (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      PROFIT
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                      <XCircle className="h-3 w-3" />
                      LOSS
                    </span>
                  )}

                  <span className="font-bold text-white">{t.pair}</span>
                  <span className="text-[11px] text-slate-400">
                    <span className="text-emerald-400">{t.buyExchangeName}</span> →{' '}
                    <span className="text-rose-400">{t.sellExchangeName}</span>
                  </span>
                  {t.chain && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {t.chain}
                    </span>
                  )}
                  <span className="text-[11px] text-slate-400">
                    Cap ${t.capitalUsd.toLocaleString()}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right text-[11px] text-slate-400">
                    <div>
                      Exp: <span className="text-slate-200">+${t.expectedNetProfitUsd.toFixed(2)}</span>
                    </div>
                    <div>
                      {t.status === 'settled' ? 'Settled' : 'Live'}:{' '}
                      <span className={pnl >= 0 ? 'font-bold text-emerald-400' : 'font-bold text-rose-400'}>
                        {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} ({roi >= 0 ? '+' : ''}
                        {roi.toFixed(2)}%)
                      </span>
                    </div>
                  </div>

                  {t.status === 'in_transit' && (
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full bg-purple-400 transition-all"
                          style={{ width: `${pctDone}%` }}
                        />
                      </div>
                      <button
                        onClick={() => settleTrade(t)}
                        className="rounded border border-purple-500/40 bg-purple-500/15 px-2 py-1 text-[10px] font-semibold text-purple-200 hover:bg-purple-500/30"
                      >
                        Settle Now
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
