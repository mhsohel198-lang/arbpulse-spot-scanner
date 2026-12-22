import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Download,
  History,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { AnalyticsSummary, CompletedHistoryResponse } from '../types';

type SubTab = 'overview' | 'history';

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(rem).padStart(2, '0')}s`;
}

function formatUtcTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return d.toISOString().slice(11, 19) + ' UTC';
}

function gradeBadgeClass(grade: string): string {
  if (grade === 'S') return 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/50';
  if (grade === 'A') return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40';
  if (grade === 'B') return 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30';
  return 'bg-slate-800 text-slate-400';
}

export const ScanAnalyticsDrawer: React.FC = () => {
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [history, setHistory] = useState<CompletedHistoryResponse | null>(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [aRes, hRes] = await Promise.all([
        fetch('/api/analytics'),
        fetch('/api/history?limit=250'),
      ]);
      if (aRes.ok) setData(await aRes.json());
      if (hRes.ok) setHistory(await hRes.json());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const handleClearHistory = async () => {
    await fetch('/api/history', { method: 'DELETE' });
    await load();
  };

  const filteredRecords = useMemo(() => {
    const records = history?.records ?? [];
    const q = historyQuery.trim().toUpperCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.pair.toUpperCase().includes(q) ||
        r.buy_exchange_name.toUpperCase().includes(q) ||
        r.sell_exchange_name.toUpperCase().includes(q) ||
        (r.best_chain || '').toUpperCase().includes(q),
    );
  }, [history, historyQuery]);

  if (!data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-8 text-center text-sm text-slate-400">
        Loading 24-hour Scan Analytics...
      </div>
    );
  }

  const maxHourly = Math.max(...data.hourly_24h.map((h) => h.count), 1);

  return (
    <div className="space-y-5">
      {/* Header + Sub-Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-white">Scan Analytics &amp; History</h2>
          </div>

          <div className="inline-flex rounded-lg border border-slate-800 bg-[#0b101b] p-0.5 text-xs">
            <button
              onClick={() => setSubTab('overview')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                subTab === 'overview'
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              24h Overview
            </button>
            <button
              onClick={() => setSubTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                subTab === 'history'
                  ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Completed History
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {history?.total_completed ?? 0}
              </span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/history/export.csv"
            download
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0f1623] px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {subTab === 'overview' ? (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="text-xs text-slate-400">24h Profitable Opportunities</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">{data.total_24h}</div>
              <div className="mt-1 text-[11px] text-slate-500">Deduplicated profitable signals</div>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-[#0f1623] p-4">
              <div className="flex items-center gap-1.5 text-xs text-emerald-400">
                <Activity className="h-3.5 w-3.5" />
                Running Hour ({data.running_hour.hour_label})
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-white">{data.running_hour.total}</div>
              <div className="mt-1 text-[11px] text-slate-400">
                Across {data.running_hour.exchanges.length} active exchanges
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                Peak Hour (UTC)
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-sky-400">{data.peak_hour}</div>
              <div className="mt-1 text-[11px] text-slate-500">{data.peak_hour_count} opportunities</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
                Top Exchange (24h)
              </div>
              <div className="mt-1 font-mono text-2xl font-bold uppercase text-amber-400">{data.top_exchange}</div>
              <div className="mt-1 text-[11px] text-slate-500">Most frequent profitable legs</div>
            </div>
          </div>

          {/* Running Hour Exchange Breakdown */}
          <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
            <h3 className="mb-3 text-sm font-semibold text-white">
              Running Hour Live Breakdown — {data.running_hour.hour_label} ({data.running_hour.total} total)
            </h3>
            {data.running_hour.exchanges.length === 0 ? (
              <p className="text-xs text-slate-500">No profitable opportunities recorded in the current hour yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {data.running_hour.exchanges.map((item) => (
                  <div
                    key={item.exchange}
                    className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs"
                  >
                    <span className="font-semibold uppercase text-slate-200">{item.exchange}</span>
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-bold text-emerald-300">
                      {item.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 24-Hour Hourly Bar Chart */}
          <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
            <h3 className="mb-4 text-sm font-semibold text-white">Hourly Profitable Opportunities (Last 24 Hours UTC)</h3>
            <div className="flex h-44 items-end gap-1.5 overflow-x-auto pb-2">
              {data.hourly_24h.map((h) => {
                const pct = Math.max((h.count / maxHourly) * 100, h.count > 0 ? 8 : 2);
                return (
                  <div key={h.hour_bucket} className="flex min-w-[28px] flex-1 flex-col items-center gap-1">
                    <span className="font-mono text-[10px] text-slate-400">{h.count > 0 ? h.count : ''}</span>
                    <div className="flex h-28 w-full items-end">
                      <div
                        title={`${h.hour_bucket} UTC: ${h.count} opps (Avg +${h.avg_net_pct}%, Max +${h.max_net_pct}%)`}
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t transition-all ${
                          h.is_current_hour
                            ? 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.4)]'
                            : h.count > 0
                            ? 'bg-sky-500/75 hover:bg-sky-400'
                            : 'bg-slate-800'
                        }`}
                      />
                    </div>
                    <span className={`font-mono text-[10px] ${h.is_current_hour ? 'font-bold text-emerald-400' : 'text-slate-500'}`}>
                      {h.hour_label.slice(0, 2)}h
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Exchange × Hour Matrix (24h Heatmap) */}
          <div className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden">
            <div className="border-b border-slate-800 px-4 py-3">
              <h3 className="text-sm font-semibold text-white">Exchange-Wise Hourly Opportunities Matrix (24h)</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0b101b] text-slate-400">
                    <th className="sticky left-0 bg-[#0b101b] px-3 py-2 text-left">Exchange</th>
                    <th className="px-2 py-2 text-right text-emerald-400">Now</th>
                    <th className="px-2 py-2 text-right">24h</th>
                    {data.hourly_24h.map((h) => (
                      <th
                        key={h.hour_bucket}
                        className={`px-1.5 py-2 text-center text-[10px] ${
                          h.is_current_hour ? 'text-emerald-400 font-bold' : 'text-slate-500'
                        }`}
                      >
                        {h.hour_label.slice(0, 2)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {data.exchange_hourly_matrix.length === 0 ? (
                    <tr>
                      <td colSpan={27} className="px-4 py-8 text-center text-slate-500">
                        Waiting for profitable opportunities to populate the exchange-wise hourly matrix...
                      </td>
                    </tr>
                  ) : (
                    data.exchange_hourly_matrix.map((row) => (
                      <tr key={row.exchange} className="hover:bg-[#141e30]">
                        <td className="sticky left-0 bg-[#0f1623] px-3 py-2 font-semibold uppercase text-slate-200">
                          {row.exchange}
                        </td>
                        <td className="px-2 py-2 text-right font-bold text-emerald-400">{row.running_hour_count}</td>
                        <td className="px-2 py-2 text-right font-semibold text-white">{row.total_24h}</td>
                        {row.hourly.map((cell) => (
                          <td key={cell.hour_bucket} className="px-1 py-1.5 text-center">
                            <span
                              className={`inline-block min-w-[22px] rounded px-1 py-0.5 text-[10px] ${
                                cell.count === 0
                                  ? 'text-slate-700'
                                  : cell.count >= 10
                                  ? 'bg-emerald-500/35 font-bold text-emerald-200'
                                  : cell.count >= 4
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-sky-500/15 text-sky-300'
                              }`}
                            >
                              {cell.count || '·'}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* ==================== COMPLETED OPPORTUNITY HISTORY + CSV EXPORT ==================== */
        <div className="space-y-4">
          {/* History KPI Cards */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="text-xs text-slate-400">Completed Opportunities</div>
              <div className="mt-1 font-mono text-2xl font-bold text-cyan-400">
                {history?.total_completed ?? 0}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Tracked from first seen to vanish</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="text-xs text-slate-400">Average Lifetime</div>
              <div className="mt-1 font-mono text-2xl font-bold text-white">
                {formatDuration(history?.avg_lifetime_sec ?? 0)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Mean spread window duration</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="text-xs text-slate-400">Max Peak Exec Profit</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
                +${(history?.max_exec_profit_usd ?? 0).toFixed(2)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Highest real book profit seen</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <div className="text-xs text-slate-400">$50 / $100 Target Hits</div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-400">
                {history?.target_50_hits ?? 0}{' '}
                <span className="text-base text-slate-500">/</span>{' '}
                <span className="text-cyan-400">{history?.target_100_hits ?? 0}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Feasible $50+ / $100+ windows</div>
            </div>
          </div>

          {/* Top Repeating Pairs */}
          {history && history.top_repeating_pairs.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-[#0f1623] p-4">
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Top Repeating Arbitrage Pairs
              </h3>
              <div className="flex flex-wrap gap-2">
                {history.top_repeating_pairs.map((p) => (
                  <button
                    key={p.pair}
                    onClick={() => setHistoryQuery(p.pair)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0b101b] px-2.5 py-1.5 font-mono text-xs hover:border-cyan-500/50"
                  >
                    <span className="font-bold text-white">{p.pair}</span>
                    <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300">
                      {p.count}×
                    </span>
                    <span className="text-[10px] text-slate-400">
                      avg {formatDuration(p.avg_lifetime_sec)}
                    </span>
                    <span className="text-[10px] text-emerald-400">
                      +${p.max_exec_profit_usd.toFixed(0)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Completed History Table */}
          <div className="rounded-xl border border-slate-800 bg-[#0f1623] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white">Completed Opportunities Log</h3>
                <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                  {filteredRecords.length} rows
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-52">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                  <input
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder="Filter pair / exchange..."
                    className="w-full rounded-lg border border-slate-700 bg-[#0b101b] py-1.5 pl-8 pr-3 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                {(history?.total_completed ?? 0) > 0 && (
                  <button
                    onClick={handleClearHistory}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0b101b] text-[11px] uppercase text-slate-400">
                    <th className="px-3 py-2.5 text-left">Grade</th>
                    <th className="px-3 py-2.5 text-left">Pair</th>
                    <th className="px-3 py-2.5 text-left">Buy → Sell</th>
                    <th className="px-3 py-2.5 text-left">Chain / ETA</th>
                    <th className="px-3 py-2.5 text-right">Lifetime</th>
                    <th className="px-3 py-2.5 text-right">Peak Net %</th>
                    <th className="px-3 py-2.5 text-right">Peak Exec $</th>
                    <th className="px-3 py-2.5 text-right">Stability</th>
                    <th className="px-3 py-2.5 text-right">Targets</th>
                    <th className="px-3 py-2.5 text-right">Vanished</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                        No vanished opportunities logged yet. As live spreads close, their full lifetime and peak profit will appear here automatically.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((r, idx) => (
                      <tr key={`${r.id}-${r.vanished_at}-${idx}`} className="hover:bg-[#141e30]">
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${gradeBadgeClass(r.best_grade)}`}>
                            {r.best_grade} · {r.peak_score}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-bold text-white whitespace-nowrap">{r.pair}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="text-emerald-400">{r.buy_exchange_name}</span>
                          <span className="mx-1 text-slate-500">→</span>
                          <span className="text-rose-400">{r.sell_exchange_name}</span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {r.best_chain ? (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              {r.best_chain}
                              {r.transfer_eta_min !== null && ` · ~${r.transfer_eta_min}m`}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-200 whitespace-nowrap">
                          {formatDuration(r.lifetime_sec)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-emerald-400 whitespace-nowrap">
                          +{r.peak_net_pct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-cyan-300 whitespace-nowrap">
                          +${r.peak_exec_profit_usd.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span
                            className={
                              r.spread_stability_score >= 75
                                ? 'text-emerald-400'
                                : r.spread_stability_score >= 45
                                ? 'text-amber-300'
                                : 'text-rose-400'
                            }
                          >
                            {r.spread_stability_score}%
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className={r.target_50_met ? 'text-emerald-400' : 'text-slate-600'}>$50✓</span>
                          {' '}
                          <span className={r.target_100_met ? 'text-cyan-400' : 'text-slate-600'}>$100✓</span>
                        </td>
                        <td className="px-3 py-2.5 text-right text-[11px] text-slate-400 whitespace-nowrap">
                          {formatUtcTime(r.vanished_at)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
